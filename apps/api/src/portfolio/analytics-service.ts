import type {
  CompositionResponse,
  FeesResponse,
  PnlResponse,
  PortfolioResponse,
  PositionsResponse,
} from '@defigents/api-contract';
import { BTC_REFERENCE, decimal, EUR_REFERENCE, type DecimalString } from '@defigents/core';
import type { TenantContext } from '@defigents/db';
import type { SessionContext } from '../auth/session.ts';
import { composition } from './composition.ts';
import type { FeeRow } from './fee-repository.ts';
import { networkFees } from './fees.ts';
import { profitAndLoss } from './pnl.ts';
import { priceIn, PriceNeeds, type LedgerRow, type PriceSeries } from './pnl-repository.ts';
import type { Holding } from './valuation.ts';
import { requireWallet, scopeKey, type WalletScope } from './wallet-scope.ts';

/** What the profit and loss reads (Fase 4b). */
export interface PnlReads {
  ledger: (ctx: TenantContext, scope: WalletScope) => Promise<LedgerRow[]>;
  firstSeen: (ctx: TenantContext, scope: WalletScope, assetIds: readonly string[]) => Promise<Map<string, Date>>;
  current: (ctx: TenantContext, scope: WalletScope) => Promise<{ holdings: Holding[] }>;
  decimals: (assetIds: readonly string[]) => Promise<Map<string, number>>;
  spam: (assetIds: readonly string[]) => Promise<Set<string>>;
  latestPrices: (assetIds: readonly string[]) => Promise<ReadonlyMap<string, DecimalString>>;
  /** The prices the moments asked need (never the whole stored series). */
  priceSeries: (needs: PriceNeeds) => Promise<Map<string, PriceSeries>>;
}

const DAY_MS = 86_400_000;
/** A movement's price: the last one before it, at most this much older (past prices are daily). */
const PRICE_AGE_MS = 4 * DAY_MS;
const REFERENCES = { eur: EUR_REFERENCE, btc: BTC_REFERENCE } as const;
/**
 * The profit and loss reads the whole history: a second for thousands of movements, 5 to 15 s in
 * production (2026-12-05). A result is fresh for 2 minutes (balances change every hour, prices
 * every 15 minutes); for an hour after that it is still answered at once while a new one is
 * worked out behind it, so pages never wait for it again once it was worked out.
 */
const PNL_FRESH_MS = 2 * 60_000;
const PNL_STALE_MS = 60 * 60_000;

interface KeptPnl {
  readonly at: number;
  readonly result: Promise<PnlResponse>;
  /** The answer, once the work is done. */
  done?: PnlResponse;
  /** A newer one is being worked out. */
  refreshing?: boolean;
}

/**
 * The prices the profit and loss looks up: each tracked coin when it moved and when it was first
 * seen, the euro and bitcoin rates at all those moments, and everything now.
 */
function pnlNeeds(
  rows: readonly LedgerRow[],
  tracked: ReadonlySet<string>,
  firstSeen: ReadonlyMap<string, Date>,
  now: Date,
): PriceNeeds {
  const needs = new PriceNeeds();
  const need = (assetId: string, at: Date): void => {
    needs.add(assetId, at);
    for (const reference of Object.values(REFERENCES)) needs.add(reference, at);
  };
  for (const row of rows) if (row.assetId !== null && tracked.has(row.assetId)) need(row.assetId, row.ts);
  for (const [assetId, at] of firstSeen) if (tracked.has(assetId)) need(assetId, at);
  for (const assetId of tracked) need(assetId, now);
  return needs;
}

export interface AnalyticsServiceDeps {
  portfolio: (session: SessionContext, tenantId: string, scope: WalletScope) => Promise<PortfolioResponse>;
  positions: (session: SessionContext, tenantId: string, scope: WalletScope) => Promise<PositionsResponse>;
  /** The workspace's wallets and their families (exchange accounts, entries by hand, on chain). */
  walletFamilies: (session: SessionContext, tenantId: string) => Promise<ReadonlyMap<string, string>>;
  /** Addresses of the workspace's wallets, lower case. */
  ownAddresses: (session: SessionContext, tenantId: string) => Promise<Set<string>>;
  pnl: PnlReads;
  /** Fees the wallets in view paid, oldest first. */
  fees: (ctx: TenantContext, scope: WalletScope) => Promise<FeeRow[]>;
}

/**
 * Analytics of the coins (Fase 4b): built on the same readings as the home page and Earn, so
 * every figure agrees with them. Any member; the services below check the access.
 */
export class AnalyticsService {
  readonly #deps: AnalyticsServiceDeps;
  readonly #pnl = new Map<string, KeptPnl>();

  constructor(deps: AnalyticsServiceDeps) {
    this.#deps = deps;
  }

  async composition(session: SessionContext, tenantId: string, scope: WalletScope): Promise<CompositionResponse> {
    const portfolio = await this.#deps.portfolio(session, tenantId, scope);
    const [positions, families] = await Promise.all([
      this.#deps.positions(session, tenantId, scope),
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
  async pnl(session: SessionContext, tenantId: string, scope: WalletScope): Promise<PnlResponse> {
    // The portfolio checks the access (and the wallet) first, every time.
    const portfolio = await this.#deps.portfolio(session, tenantId, scope);
    const key = `${tenantId}|${scopeKey(scope)}`;
    const now = Date.now();
    const kept = this.#pnl.get(key);
    if (kept && now - kept.at < PNL_FRESH_MS) return kept.result;
    if (kept?.done && now - kept.at < PNL_STALE_MS) {
      if (!kept.refreshing) {
        kept.refreshing = true;
        this.#startPnl(key, session, tenantId, scope, portfolio).catch(() => {
          kept.refreshing = false;
        });
      }
      return kept.done;
    }
    return this.#startPnl(key, session, tenantId, scope, portfolio);
  }

  /** Works the profit and loss out and keeps it; a failure forgets it (the stale one stays meanwhile). */
  #startPnl(
    key: string,
    session: SessionContext,
    tenantId: string,
    scope: WalletScope,
    portfolio: PortfolioResponse,
  ): Promise<PnlResponse> {
    const result = this.#computePnl(session, tenantId, scope, portfolio);
    result.then(
      (done) => {
        this.#pnl.set(key, { at: Date.now(), result, done });
      },
      () => {
        if (this.#pnl.get(key)?.result === result) this.#pnl.delete(key);
      },
    );
    // A first request waits for it; a refresh behind a stale answer does not replace that until done.
    if (!this.#pnl.get(key)?.done) this.#pnl.set(key, { at: Date.now(), result });
    return result;
  }

  /** Network fees the wallets paid (Fase 4b), at the price of each fee's day. */
  async fees(session: SessionContext, tenantId: string, scope: WalletScope): Promise<FeesResponse> {
    // The wallet list checks the access; a wallet of another workspace is not found.
    requireWallet(scope, await this.#deps.walletFamilies(session, tenantId));
    const ctx: TenantContext = { tenantId, userId: session.userId };
    const rows = await this.#deps.fees(ctx, scope);
    const assets = [...new Set(rows.map((r) => r.feeAssetId))];
    const needs = new PriceNeeds();
    for (const row of rows) needs.add(row.feeAssetId, row.ts);
    const [decimals, series] = await Promise.all([this.#deps.pnl.decimals(assets), this.#deps.pnl.priceSeries(needs)]);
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
    scope: WalletScope,
    portfolio: PortfolioResponse,
  ): Promise<PnlResponse> {
    const ctx: TenantContext = { tenantId, userId: session.userId };
    const reads = this.#deps.pnl;
    const [rows, current, own] = await Promise.all([
      reads.ledger(ctx, scope),
      reads.current(ctx, scope),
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
    const [decimals, spam, latest] = await Promise.all([reads.decimals(ids), reads.spam(ids), reads.latestPrices(ids)]);
    const tracked = new Set(ids.filter((id) => latest.has(id) && !spam.has(id)));
    // Only the coins with a result: a busy wallet holds a thousand worthless tokens besides.
    const firstSeen = await reads.firstSeen(
      ctx,
      scope,
      [...held.keys()].filter((id) => tracked.has(id)),
    );
    const series = await reads.priceSeries(pnlNeeds(rows, tracked, firstSeen, new Date()));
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
