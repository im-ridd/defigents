import type {
  AnalyticsQuery,
  CompositionResponse,
  FeesResponse,
  PnlResponse,
  PortfolioResponse,
  PositionsResponse,
} from '@defigents/api-contract';
import { BTC_REFERENCE, decimal, EUR_REFERENCE, type DecimalString } from '@defigents/core';
import type { TenantContext } from '@defigents/db';
import type { SessionContext } from '../auth/session.ts';
import { NotFoundError } from '../errors.ts';
import { composition } from './composition.ts';
import type { FeeRow } from './fee-repository.ts';
import { networkFees } from './fees.ts';
import { profitAndLoss } from './pnl.ts';
import { priceIn, type LedgerRow, type PriceSeries } from './pnl-repository.ts';
import type { Holding } from './valuation.ts';

/** What the profit and loss reads (Fase 4b). */
export interface PnlReads {
  ledger: (ctx: TenantContext, walletId: string | undefined) => Promise<LedgerRow[]>;
  firstSeen: (
    ctx: TenantContext,
    walletId: string | undefined,
    assetIds: readonly string[],
  ) => Promise<Map<string, Date>>;
  current: (ctx: TenantContext, walletId: string | undefined) => Promise<{ holdings: Holding[] }>;
  decimals: (assetIds: readonly string[]) => Promise<Map<string, number>>;
  spam: (assetIds: readonly string[]) => Promise<Set<string>>;
  latestPrices: (assetIds: readonly string[]) => Promise<ReadonlyMap<string, DecimalString>>;
  priceSeries: (assetIds: readonly string[]) => Promise<Map<string, PriceSeries>>;
}

const DAY_MS = 86_400_000;
/** A movement's price: the last one before it, at most this much older (past prices are daily). */
const PRICE_AGE_MS = 4 * DAY_MS;
const REFERENCES = { eur: EUR_REFERENCE, btc: BTC_REFERENCE } as const;
/**
 * The profit and loss reads the whole history (about a second for thousands of movements): kept
 * this long per workspace and wallet. Balances change every hour and prices every 15 minutes.
 */
const PNL_TTL_MS = 2 * 60_000;

export interface AnalyticsServiceDeps {
  portfolio: (session: SessionContext, tenantId: string, walletId?: string) => Promise<PortfolioResponse>;
  positions: (session: SessionContext, tenantId: string, walletId?: string) => Promise<PositionsResponse>;
  /** The workspace's wallets and their families (exchange accounts, entries by hand, on chain). */
  walletFamilies: (session: SessionContext, tenantId: string) => Promise<ReadonlyMap<string, string>>;
  /** Addresses of the workspace's wallets, lower case. */
  ownAddresses: (session: SessionContext, tenantId: string) => Promise<Set<string>>;
  pnl: PnlReads;
  /** Fees the wallets in view paid, oldest first. */
  fees: (ctx: TenantContext, walletId: string | undefined) => Promise<FeeRow[]>;
}

/**
 * Analytics of the coins (Fase 4b): built on the same readings as the home page and Earn, so
 * every figure agrees with them. Any member; the services below check the access.
 */
export class AnalyticsService {
  readonly #deps: AnalyticsServiceDeps;
  readonly #pnl = new Map<string, { at: number; result: Promise<PnlResponse> }>();

  constructor(deps: AnalyticsServiceDeps) {
    this.#deps = deps;
  }

  async composition(session: SessionContext, tenantId: string, query: AnalyticsQuery): Promise<CompositionResponse> {
    const portfolio = await this.#deps.portfolio(session, tenantId, query.walletId);
    const [positions, families] = await Promise.all([
      this.#deps.positions(session, tenantId, query.walletId),
      this.#deps.walletFamilies(session, tenantId),
    ]);
    return composition({
      totalUsd: decimal(portfolio.totalUsd),
      coins: portfolio.coins,
      wallets: portfolio.byWallet.map((w) => ({
        family: families.get(w.walletId) ?? 'eip155',
        valueUsd: decimal(w.valueUsd),
      })),
      earningUsd: decimal(positions.summary.valueUsd),
    });
  }

  /** Profit and loss of the coins (Fase 4b, ADR 0028). */
  async pnl(session: SessionContext, tenantId: string, query: AnalyticsQuery): Promise<PnlResponse> {
    // The portfolio checks the access (and the wallet) first, every time.
    const portfolio = await this.#deps.portfolio(session, tenantId, query.walletId);
    const key = `${tenantId}|${query.walletId ?? ''}`;
    const now = Date.now();
    const kept = this.#pnl.get(key);
    if (kept && now - kept.at < PNL_TTL_MS) return kept.result;
    const result = this.#computePnl(session, tenantId, query.walletId, portfolio);
    this.#pnl.set(key, { at: now, result });
    result.catch(() => this.#pnl.delete(key));
    return result;
  }

  /** Network fees the wallets paid (Fase 4b), at the price of each fee's day. */
  async fees(session: SessionContext, tenantId: string, query: AnalyticsQuery): Promise<FeesResponse> {
    // The wallet list checks the access; a wallet of another workspace is not found.
    const families = await this.#deps.walletFamilies(session, tenantId);
    if (query.walletId !== undefined && !families.has(query.walletId)) throw new NotFoundError('Wallet not found');
    const ctx: TenantContext = { tenantId, userId: session.userId };
    const rows = await this.#deps.fees(ctx, query.walletId);
    const assets = [...new Set(rows.map((r) => r.feeAssetId))];
    const [decimals, series] = await Promise.all([this.#deps.pnl.decimals(assets), this.#deps.pnl.priceSeries(assets)]);
    return networkFees({
      rows,
      decimals,
      priceAt: (assetId, at) => priceIn(series.get(assetId), at.getTime(), PRICE_AGE_MS),
      now: new Date(),
    });
  }

  async #computePnl(
    session: SessionContext,
    tenantId: string,
    walletId: string | undefined,
    portfolio: PortfolioResponse,
  ): Promise<PnlResponse> {
    const query = { walletId };
    const ctx: TenantContext = { tenantId, userId: session.userId };
    const reads = this.#deps.pnl;
    const [rows, current, own] = await Promise.all([
      reads.ledger(ctx, query.walletId),
      reads.current(ctx, query.walletId),
      this.#deps.ownAddresses(session, tenantId),
    ]);
    const held = new Map<string, { raw: bigint; decimals: number }>();
    for (const h of current.holdings) {
      const known = held.get(h.assetId);
      held.set(h.assetId, { raw: (known?.raw ?? 0n) + h.raw, decimals: h.decimals });
    }
    const ids = [
      ...new Set([
        ...rows.flatMap((r) => (r.assetId === null ? [r.feeAssetId] : [r.assetId, r.feeAssetId])),
        ...held.keys(),
      ]),
    ];
    const [decimals, spam, latest, firstSeen] = await Promise.all([
      reads.decimals(ids),
      reads.spam(ids),
      reads.latestPrices(ids),
      reads.firstSeen(ctx, query.walletId, [...held.keys()]),
    ]);
    const tracked = new Set(ids.filter((id) => latest.has(id) && !spam.has(id)));
    const series = await reads.priceSeries([...tracked, ...Object.values(REFERENCES)]);
    const priceAt = (assetId: string, at: Date): DecimalString | undefined =>
      priceIn(series.get(assetId), at.getTime(), PRICE_AGE_MS);
    return profitAndLoss({
      rows,
      ownAddresses: own,
      decimals,
      tracked,
      priceAt,
      rateAt: (unit, at) => priceAt(REFERENCES[unit], at),
      held,
      firstSeen,
      coins: portfolio.coins,
      ratesNow: {
        eur: portfolio.rates.eur === null ? null : decimal(portfolio.rates.eur),
        btc: portfolio.rates.btc === null ? null : decimal(portfolio.rates.btc),
      },
    });
  }
}
