import type {
  HistoryRange,
  HistoryResponse,
  PriceHistoryQuery,
  PriceHistoryResponse,
  MembershipRole,
  PortfolioResponse,
  RefreshResponse,
  WalletFamily,
} from '@defigents/api-contract';
import type { TenantContext } from '@defigents/db';
import type { SessionPolicy } from '../config.ts';
import { requireRecentReauth, type SessionContext } from '../auth/session.ts';
import { ForbiddenError, InvalidWalletError, NotFoundError, WalletStateError } from '../errors.ts';
import type { NameStatus } from '@defigents/api-contract';
import { REFERENCE_ASSETS } from '@defigents/core';
import {
  accountNameCandidates,
  detectWalletFamilies,
  NAMED_ACCOUNT_FAMILIES,
  nameServiceOf,
  resolvedCandidate,
  type WalletCandidate,
} from './detect.ts';
import { freshness } from './freshness.ts';
import type { PortfolioRepository } from './portfolio-repository.ts';
import type { SnapshotTrigger } from './snapshot-trigger.ts';
import { afterAnchors, pastValue, reasonsView } from './past-value.ts';
import { POWER_UNITS } from './power-units.ts';
import { toCandles, withReadings } from './price-candles.ts';
import { rateSeries, ratesOf } from './rates.ts';
import { isSpam, valueHistory, valuePortfolio } from './valuation.ts';
import type { VenueValuesRepository } from './venue-values-repository.ts';
import { addVenueValues } from './venue-values.ts';
import type { WalletLookups } from './wallet-lookups.ts';
import type { WalletRepository, WalletRow } from './wallet-repository.ts';
import { requireWallet, type WalletScope } from './wallet-scope.ts';

const REFERENCE_SET: ReadonlySet<string> = new Set(REFERENCE_ASSETS);
const NO_RATES = { eur: null, btc: null };

/** Who may change wallets; viewers only read (brief §7, RBAC). */
const WRITERS = new Set<MembershipRole>(['owner', 'admin']);
/** The refresh button can ask the worker once a minute per workspace. */
const REFRESH_COOLDOWN_MS = 60_000;

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** Window and bucket of each chart range: about 60-120 points each. */
interface RangeSpec {
  readonly span: number;
  readonly stepMs: number;
  readonly step: string;
}
const RANGES: Readonly<Record<Exclude<HistoryRange, 'all'>, RangeSpec>> = {
  '1d': { span: DAY, stepMs: HOUR, step: '1 hour' },
  '7d': { span: 7 * DAY, stepMs: 2 * HOUR, step: '2 hours' },
  '30d': { span: 30 * DAY, stepMs: 12 * HOUR, step: '12 hours' },
  '90d': { span: 90 * DAY, stepMs: DAY, step: '1 day' },
  '1y': { span: 365 * DAY, stepMs: 3 * DAY, step: '3 days' },
};
/** `all`: whole days per bucket, so that the whole history fits in about this many points. */
const ALL_POINTS = 150;

/** The `all` range: from the first transaction or snapshot (at least a week), in whole days. */
function allRange(first: Date | null, to: Date): RangeSpec {
  const span = Math.max(7 * DAY, to.getTime() - (first?.getTime() ?? to.getTime()) + DAY);
  const days = Math.max(1, Math.ceil(span / DAY / ALL_POINTS));
  return { span, stepMs: days * DAY, step: `${String(days)} days` };
}
const ORIGIN = new Date(0);

/** Buckets of a chart: their starts, the SQL window, and the index of a bucket start. */
function chartWindow(spec: RangeSpec, to: Date) {
  const first = Math.floor((to.getTime() - spec.span) / spec.stepMs) * spec.stepMs;
  const buckets = Array.from(
    { length: Math.floor((to.getTime() - first) / spec.stepMs) + 1 },
    (_, i) => new Date(first + i * spec.stepMs),
  );
  return {
    first,
    buckets,
    window: { from: new Date(first), to, step: spec.step, origin: ORIGIN },
    index: (start: Date | null): number => (start === null ? -1 : Math.round((start.getTime() - first) / spec.stepMs)),
    /** End of bucket i (the last one ends now). */
    at: (i: number): string => new Date(Math.min(first + (i + 1) * spec.stepMs, to.getTime())).toISOString(),
  };
}

const DAY_MS = 86_400_000;
/** The day-ago price may be a few hours older (prices are read every 15 minutes, past ones daily). */
const DAY_AGO_TOLERANCE_MS = 6 * 3_600_000;

export interface PortfolioOptions {
  readonly scope: WalletScope;
  readonly includeHidden: boolean;
}

export interface HistoryOptions {
  readonly range: HistoryRange;
  readonly scope: WalletScope;
}

export interface PortfolioServiceDeps {
  wallets: WalletRepository;
  portfolio: PortfolioRepository;
  membershipRole: (userId: string, tenantId: string) => Promise<MembershipRole | undefined>;
  trigger: SnapshotTrigger;
  /** The platform's operator, the only one with the refresh button (the wallets of Agents are read live). */
  isOperator: (userId: string) => Promise<boolean>;
  /** Name resolution and Steem/Hive account checks, answered by the worker (ADR 0016). */
  lookups: WalletLookups;
  policy: SessionPolicy;
  /** The managed wallets' venue accounts (Agents 3-10f); without it, none. */
  venues?: Pick<VenueValuesRepository, 'latest' | 'between'>;
  now?: () => Date;
}

export interface Detection {
  candidates: WalletCandidate[];
  nameService: string | null;
  nameStatus: NameStatus | null;
}

/** Wallets and portfolio views of a workspace, with role checks. */
export class PortfolioService {
  readonly #deps: PortfolioServiceDeps;
  readonly #now: () => Date;
  /** Last manual refresh of each workspace (epoch ms). */
  readonly #refreshedAt = new Map<string, number>();

  constructor(deps: PortfolioServiceDeps) {
    this.#deps = deps;
    this.#now = deps.now ?? (() => new Date());
  }

  async #access(session: SessionContext, tenantId: string, write: boolean): Promise<TenantContext> {
    const role = await this.#deps.membershipRole(session.userId, tenantId);
    // Not a member: answer as if the workspace did not exist.
    if (role === undefined) throw new NotFoundError('Workspace not found');
    if (write && !WRITERS.has(role)) throw new ForbiddenError('Only owners and admins can change wallets');
    return { tenantId, userId: session.userId };
  }

  /**
   * What a pasted text is: addresses of one or more families, or a name of a name service
   * resolved to its address. Steem/Hive names are proposed only where the account exists, when
   * that can be checked (ADR 0016).
   */
  async detect(session: SessionContext, tenantId: string, text: string): Promise<Detection> {
    await this.#access(session, tenantId, false);
    const service = nameServiceOf(text);
    if (service !== undefined) {
      // The same text may also be a Steem/Hive account: both are offered, the user picks.
      const [named, accounts] = await Promise.all([
        this.#detectName(text.trim().toLowerCase(), service),
        this.#namedAccounts(text),
      ]);
      return { ...named, candidates: [...named.candidates, ...accounts] };
    }
    const candidates = detectWalletFamilies(text);
    return { candidates: await this.#existingAccounts(candidates, text), nameService: null, nameStatus: null };
  }

  async #detectName(name: string, service: string): Promise<Detection> {
    const result = await this.#deps.lookups.resolveName(name);
    const none = (nameStatus: NameStatus): Detection => ({ candidates: [], nameService: service, nameStatus });
    if (result === undefined) return none('unavailable');
    if (result.status !== 'resolved') return none(result.status);
    const candidate = resolvedCandidate(result.namespace, result.address, name);
    return candidate ? { candidates: [candidate], nameService: service, nameStatus: 'resolved' } : none('not-found');
  }

  /** Steem/Hive accounts named like a name-service name: only those known to exist. */
  async #namedAccounts(text: string): Promise<WalletCandidate[]> {
    const candidates = accountNameCandidates(text);
    if (candidates.length === 0) return [];
    const result = await this.#deps.lookups.accountsExist(text.trim().toLowerCase());
    return result === undefined ? [] : candidates.filter((c) => result.exists[c.family] === true);
  }

  /** Drops Steem/Hive candidates whose account does not exist; keeps them when it cannot be checked. */
  async #existingAccounts(candidates: WalletCandidate[], text: string): Promise<WalletCandidate[]> {
    if (!candidates.some((c) => NAMED_ACCOUNT_FAMILIES.has(c.family))) return candidates;
    const result = await this.#deps.lookups.accountsExist(text.trim().toLowerCase());
    if (result === undefined) return candidates;
    return candidates.filter((c) => !NAMED_ACCOUNT_FAMILIES.has(c.family) || result.exists[c.family] !== false);
  }

  async listWallets(session: SessionContext, tenantId: string): Promise<WalletRow[]> {
    return this.#deps.wallets.list(await this.#access(session, tenantId, false));
  }

  async addWallet(
    session: SessionContext,
    tenantId: string,
    input: { family: WalletFamily; address: string; label: string; tags: string[] },
  ): Promise<WalletRow> {
    const ctx = await this.#access(session, tenantId, true);
    // Same rules as detection: shape, checksum and normalised form.
    const candidate = detectWalletFamilies(input.address).find((c) => c.family === input.family);
    if (!candidate) throw new InvalidWalletError();
    const tags = [...new Set(input.tags)];
    const wallet = await this.#deps.wallets.add(ctx, { ...input, address: candidate.address, tags });
    // Best effort: if the queue is unreachable, the next scheduled round snapshots the wallet anyway.
    await this.#deps.trigger.request({ tenantId, walletId: wallet.id }).catch(() => undefined);
    return wallet;
  }

  /**
   * The refresh button, for the operator alone: it spends the providers' budget everybody shares.
   * The worker reads balances, prices and new transactions now. One request a minute per workspace (one API process: the times stay in memory); a click
   * in between answers when the button can ask again.
   */
  async refresh(session: SessionContext, tenantId: string, walletId?: string): Promise<RefreshResponse> {
    const ctx = await this.#access(session, tenantId, false);
    if (!(await this.#deps.isOperator(session.userId)))
      throw new ForbiddenError('Only the operator can refresh by hand');
    if (walletId !== undefined && !(await this.#deps.wallets.list(ctx)).some((w) => w.id === walletId)) {
      throw new NotFoundError('Wallet not found');
    }
    const now = this.#now().getTime();
    const last = this.#refreshedAt.get(tenantId);
    if (last !== undefined && now - last < REFRESH_COOLDOWN_MS) {
      return { queued: false, retryAfterSeconds: Math.ceil((last + REFRESH_COOLDOWN_MS - now) / 1000) };
    }
    await this.#deps.trigger.refresh({ tenantId, ...(walletId === undefined ? {} : { walletId }) });
    this.#refreshedAt.set(tenantId, now);
    return { queued: true, retryAfterSeconds: REFRESH_COOLDOWN_MS / 1000 };
  }

  async updateWallet(
    session: SessionContext,
    tenantId: string,
    walletId: string,
    patch: { label?: string | undefined; tags?: string[] | undefined },
  ): Promise<WalletRow> {
    const ctx = await this.#access(session, tenantId, true);
    await this.#notManaged(ctx, walletId);
    await this.#deps.wallets.update(ctx, walletId, {
      ...patch,
      ...(patch.tags === undefined ? {} : { tags: [...new Set(patch.tags)] }),
    });
    const updated = (await this.#deps.wallets.list(ctx)).find((w) => w.id === walletId);
    if (!updated) throw new NotFoundError('Wallet not found');
    return updated;
  }

  /** Deleting a wallet also deletes its whole history: it needs a recent passkey confirmation. */
  async removeWallet(session: SessionContext, tenantId: string, walletId: string): Promise<void> {
    const ctx = await this.#access(session, tenantId, true);
    requireRecentReauth(session, this.#deps.policy, this.#now());
    await this.#notManaged(ctx, walletId);
    await this.#deps.wallets.remove(ctx, walletId);
  }

  /** The wallets of Agents follow their managed wallet: renamed or deleted there (ADR 0039). */
  async #notManaged(ctx: TenantContext, walletId: string): Promise<void> {
    const wallet = (await this.#deps.wallets.list(ctx)).find((w) => w.id === walletId);
    if (wallet?.managedWalletId) throw new WalletStateError('This wallet belongs to Agents: change it there');
  }

  /** Labels of the wallets in view; a wallet of another workspace is simply not found (RLS). */
  async #walletsInView(ctx: TenantContext, scope: WalletScope): Promise<Map<string, string>> {
    const labels = await this.#deps.portfolio.walletLabels(ctx, scope);
    requireWallet(scope, labels);
    return labels;
  }

  async portfolio(session: SessionContext, tenantId: string, options: PortfolioOptions): Promise<PortfolioResponse> {
    const ctx = await this.#access(session, tenantId, false);
    const repo = this.#deps.portfolio;
    const wallets = await this.#walletsInView(ctx, options.scope);
    const { holdings, readings } = await repo.current(ctx, options.scope);
    const assetIds = [...new Set(holdings.map((h) => h.assetId))];
    // Power is shown in its native coin: that coin's price is needed even when none is held.
    const natives = assetIds.flatMap((id) => {
      const unit = POWER_UNITS.get(id);
      return unit ? [unit.nativeAssetId] : [];
    });
    const withReferences = [...new Set([...assetIds, ...REFERENCE_ASSETS])];
    const dayAgo = new Date(this.#now().getTime() - DAY_MS);
    const [prices, readingsDayAgo, candlesDayAgo, meta, chainNames, venues] = await Promise.all([
      repo.latestPrices([...new Set([...withReferences, ...natives])]),
      repo.pricesAt(withReferences, dayAgo, DAY_AGO_TOLERANCE_MS),
      repo.candleOpensAt(withReferences, new Date(Math.floor(dayAgo.getTime() / HOUR) * HOUR)),
      repo.assetMeta(assetIds),
      repo.chainNames(),
      this.#deps.venues?.latest(ctx, options.scope) ?? [],
    ]);
    // The price a day ago from the exchange's or the feed's hourly candles, like the 24h change of
    // the markets; our own readings only for assets without them.
    const pricesDayAgo = new Map([...readingsDayAgo, ...candlesDayAgo]);
    const valued = valuePortfolio({
      holdings,
      prices,
      pricesDayAgo,
      meta,
      chainNames,
      wallets,
      includeHidden: options.includeHidden,
      units: POWER_UNITS,
    });
    const { asOf, late } = freshness({ holdings, readings, prices, meta, chainNames, now: this.#now() });
    return {
      ...valued,
      asOf: asOf?.toISOString() ?? null,
      late: late.map((c) => ({ ...c, since: c.since.toISOString() })),
      rates: ratesOf(prices),
      ratesDayAgo: ratesOf(pricesDayAgo),
      venues: venues.map((v) => ({
        managedWalletId: v.managedWalletId,
        venue: v.venue,
        valueUsd: v.value,
        at: v.at.toISOString(),
      })),
    };
  }

  async history(session: SessionContext, tenantId: string, options: HistoryOptions): Promise<HistoryResponse> {
    const ctx = await this.#access(session, tenantId, false);
    await this.#walletsInView(ctx, options.scope);
    const { range, scope } = options;
    const to = this.#now();
    const spec = range === 'all' ? allRange(await this.#deps.portfolio.firstActivity(ctx, scope), to) : RANGES[range];
    const { buckets, window, index, at } = chartWindow(spec, to);
    const [{ states }, past, venues] = await Promise.all([
      this.#deps.portfolio.history(ctx, window, scope),
      this.#deps.portfolio.past(ctx, window, scope),
      this.#deps.venues?.between(ctx, scope, window.from, to) ?? [],
    ]);
    const assetIds = [
      ...new Set([
        ...states.flatMap((s) => s.balances.map((b) => b.assetId)),
        ...past.anchors.flatMap((s) => s.balances.map((b) => b.assetId)),
        ...past.flows.map((f) => f.assetId),
      ]),
    ];
    const [meta, decimals, latestPrices, chainNames] = await Promise.all([
      this.#deps.portfolio.assetMeta(assetIds),
      this.#deps.portfolio.assetDecimals(assetIds),
      this.#deps.portfolio.latestPrices(assetIds),
      this.#deps.portfolio.chainNames(),
    ]);
    const spam = new Set([...meta].filter(([, m]) => isSpam(m)).map(([id]) => id));
    // Most assets of a busy wallet are spam or never priced: only the others have a price history.
    const valued = new Set(assetIds.filter((id) => !spam.has(id) && latestPrices.has(id)));
    // The reference assets too: each point's rates, for the chart in euros or bitcoin.
    const prices = await this.#deps.portfolio.priceHistory([...new Set([...valued, ...REFERENCE_ASSETS])], window);
    const bucketed = prices.map((p) => ({ assetId: p.assetId, usd: p.usd, bucket: index(p.bucketStart) }));
    // Spam and never-priced assets add nothing to any total: dropped before the per-bucket work.
    const keep = <T extends { assetId: string }>(rows: readonly T[]): T[] => rows.filter((r) => valued.has(r.assetId));
    const kept = {
      ...past,
      anchors: past.anchors.map((a) => ({ ...a, balances: keep(a.balances) })),
      flows: keep(past.flows),
    };
    const rebuilt = pastValue({ past: kept, index, decimals, spam, latestPrices });
    const held = valueHistory({
      buckets,
      states: [
        ...rebuilt.states,
        ...afterAnchors(
          states.map((s) => ({ ...s, balances: keep(s.balances), bucket: index(s.bucketStart) })),
          rebuilt.anchors,
        ),
      ],
      prices: bucketed.filter((p) => valued.has(p.assetId)),
      spam,
    });
    // A managed wallet's venue accounts count in its chart (Agents 3-10f).
    const points = addVenueValues(
      held,
      buckets.map((_, i) => Date.parse(at(i))),
      venues,
    );
    const rates = rateSeries(
      bucketed.filter((p) => REFERENCE_SET.has(p.assetId)),
      points.map((p) => p.index),
    );
    const names = (ids: Set<string>): string[] =>
      [...ids].map((id) => chainNames.get(id) ?? id).sort((a, b) => a.localeCompare(b));
    return {
      range,
      points: points.map((p, i) => ({ ts: at(p.index), totalUsd: p.totalUsd, rates: rates[i] ?? NO_RATES })),
      rebuilt: {
        before: rebuilt.rebuiltBefore === null ? null : at(rebuilt.rebuiltBefore),
        approximate: names(rebuilt.approximate),
        loading: names(rebuilt.loading),
        reasons: reasonsView(rebuilt.reasons, chainNames, new Map([...meta].map(([id, m]) => [id, m.symbol]))),
      },
    };
  }

  /**
   * Price of one asset over a range (coin detail page): the last price of each bucket, carried
   * forward over buckets without one, from the first bucket with a price. Prices are global.
   */
  async priceHistory(
    session: SessionContext,
    tenantId: string,
    query: PriceHistoryQuery,
  ): Promise<PriceHistoryResponse> {
    await this.#access(session, tenantId, false);
    const to = this.#now();
    const spec =
      query.range === 'all' ? allRange(await this.#deps.portfolio.firstPrice(query.assetId), to) : RANGES[query.range];
    const { buckets, window, index, at } = chartWindow(spec, to);
    // The exchange's or the feed's candles (ADR 0021): hourly under a day per bucket, daily above.
    const [stored, readings, references] = await Promise.all([
      this.#deps.portfolio.chartCandles(query.assetId, window, spec.stepMs < DAY ? '1h' : '1d'),
      this.#deps.portfolio.priceCandles(query.assetId, window),
      this.#deps.portfolio.priceHistory(REFERENCE_ASSETS, window),
    ]);
    const fromCandles = stored.rows.some((r) => r.bucketStart !== null);
    const rows = withReadings(stored.rows, readings);
    const candles = toCandles(
      buckets.length,
      rows.map((r) => ({ ...r, bucket: index(r.bucketStart) })),
    );
    const rates = rateSeries(
      references.map((p) => ({ assetId: p.assetId, usd: p.usd, bucket: index(p.bucketStart) })),
      candles.map((c) => c.bucket),
    );
    const points = candles.map(({ bucket, close, ...candle }, i) => ({
      ts: at(bucket),
      usd: close,
      ...candle,
      rates: rates[i] ?? NO_RATES,
    }));
    return { range: query.range, assetId: query.assetId, source: fromCandles ? stored.source : null, points };
  }
}
