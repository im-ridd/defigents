import { sql, type SQL } from 'drizzle-orm';
import type { Database, Transaction } from './client.ts';

/**
 * Typed wrappers around the SECURITY DEFINER functions of migration 0006 (ADR 0008): the app role
 * cannot write global tables, it can only call these narrow functions.
 */
type Executor = Database | Transaction;

export interface AssetRecord {
  id: string;
  chainId: string;
  symbol?: string | undefined;
  name?: string | undefined;
  decimals?: number | undefined;
  logoUrl?: string | undefined;
  spam?: boolean | undefined;
  source: string;
}

export interface PriceRecord {
  assetId: string;
  ts: Date;
  /** Exact decimal string (ADR 0003). */
  usd: string;
  source: string;
}

export interface WalletRef {
  tenantId: string;
  walletId: string;
}

/** Merges asset metadata (a missing field never erases a known one). Returns rows written. */
export async function upsertAssets(db: Executor, assets: readonly AssetRecord[]): Promise<number> {
  if (assets.length === 0) return 0;
  const payload = assets.map((a) => ({
    id: a.id,
    chain_id: a.chainId,
    symbol: a.symbol ?? null,
    name: a.name ?? null,
    decimals: a.decimals ?? null,
    logo_url: a.logoUrl ?? null,
    spam: a.spam ?? null,
    source: a.source,
  }));
  const result = await db.execute<{ written: number }>(
    sql`select app.upsert_assets(${JSON.stringify(payload)}::jsonb) as written`,
  );
  return result.rows[0]?.written ?? 0;
}

/** Appends prices; a price already stored for the same asset and instant is kept. */
export async function recordPrices(db: Executor, prices: readonly PriceRecord[]): Promise<number> {
  if (prices.length === 0) return 0;
  const payload = prices.map((p) => ({ asset_id: p.assetId, ts: p.ts.toISOString(), usd: p.usd, source: p.source }));
  const result = await db.execute<{ written: number }>(
    sql`select app.record_prices(${JSON.stringify(payload)}::jsonb) as written`,
  );
  return result.rows[0]?.written ?? 0;
}

/** Ids of every wallet of every tenant, for the scheduler. No address or label leaves the function. */
export async function listWalletRefs(db: Executor): Promise<WalletRef[]> {
  const result = await db.execute<{ tenant_id: string; wallet_id: string }>(sql`select * from app.wallet_refs()`);
  return result.rows.map((r) => ({ tenantId: r.tenant_id, walletId: r.wallet_id }));
}

export interface YieldPoolRecord {
  poolId: string;
  chainId: string;
  project: string;
  symbol: string;
  underlying: readonly string[];
  /** Symbol and USD price of each underlying token, same order (ADR 0020). */
  underlyingSymbols: readonly (string | null)[];
  underlyingPrices: readonly (string | null)[];
  /** Exact decimal strings (ADR 0003); percentages per year. */
  tvlUsd: string;
  apy: string | null;
  apyBase: string | null;
  apyReward: string | null;
  /** Yearly cost of borrowing the pool's token, net of rewards to borrowers. */
  apyBorrow: string | null;
  stablecoin: boolean;
  ilRisk: boolean;
  poolMeta: string | null;
  apyMean30d: string | null;
  apyDays: number | null;
  outlier: boolean;
  rewardSymbols: readonly string[];
  url: string | null;
}

/** Replaces every pool of one source with its latest reading; returns the pools written. */
export async function replaceYieldPools(
  db: Executor,
  source: string,
  pools: readonly YieldPoolRecord[],
): Promise<number> {
  const payload = pools.map((p) => ({
    pool_id: p.poolId,
    chain_id: p.chainId,
    project: p.project,
    symbol: p.symbol,
    underlying: p.underlying,
    underlying_symbols: p.underlyingSymbols,
    underlying_prices: p.underlyingPrices,
    tvl_usd: p.tvlUsd,
    apy: p.apy,
    apy_base: p.apyBase,
    apy_reward: p.apyReward,
    apy_borrow: p.apyBorrow,
    stablecoin: p.stablecoin,
    il_risk: p.ilRisk,
    pool_meta: p.poolMeta,
    apy_mean_30d: p.apyMean30d,
    apy_days: p.apyDays,
    outlier: p.outlier,
    reward_symbols: p.rewardSymbols,
    url: p.url,
  }));
  const result = await db.execute<{ written: number }>(
    sql`select app.replace_yield_pools(${source}, ${JSON.stringify(payload)}::jsonb) as written`,
  );
  return result.rows[0]?.written ?? 0;
}

/** Facts about a DeFi protocol (ADR 0020); decimals as exact strings. */
export interface ProtocolRecord {
  slug: string;
  name: string;
  category: string | null;
  tvlUsd: string | null;
  tvlChange7d: string | null;
  listedAt: Date | null;
  audits: number | null;
  url: string | null;
  lastHack: { at: Date; lostUsd: string | null } | null;
}

/** Replaces every protocol of one source with its latest reading; returns the protocols written. */
export async function replaceProtocols(db: Executor, source: string, list: readonly ProtocolRecord[]): Promise<number> {
  const payload = list.map((p) => ({
    slug: p.slug,
    name: p.name,
    category: p.category,
    tvl_usd: p.tvlUsd,
    tvl_change_7d: p.tvlChange7d,
    listed_at: p.listedAt?.toISOString() ?? null,
    audits: p.audits,
    url: p.url,
    last_hack_at: p.lastHack?.at.toISOString() ?? null,
    last_hack_lost_usd: p.lastHack?.lostUsd ?? null,
  }));
  const result = await db.execute<{ written: number }>(
    sql`select app.replace_protocols(${source}, ${JSON.stringify(payload)}::jsonb) as written`,
  );
  return result.rows[0]?.written ?? 0;
}

/** A price candle of a coin chart (ADR 0021); prices as exact decimal strings. */
export interface CandleRecord {
  assetId: string;
  interval: '1h' | '1d';
  start: Date;
  open: string;
  high: string;
  low: string;
  close: string;
}

const CANDLES_PER_CALL = 1000;

/** Writes candles of one source, replacing those already stored; returns the candles written. */
export async function upsertPriceCandles(
  db: Executor,
  source: string,
  candles: readonly CandleRecord[],
): Promise<number> {
  let written = 0;
  for (let i = 0; i < candles.length; i += CANDLES_PER_CALL) {
    const payload = candles.slice(i, i + CANDLES_PER_CALL).map((c) => ({
      asset_id: c.assetId,
      interval: c.interval,
      start_at: c.start.toISOString(),
      open: c.open,
      high: c.high,
      low: c.low,
      close: c.close,
    }));
    const result = await db.execute<{ written: number }>(
      sql`select app.upsert_price_candles(${source}, ${JSON.stringify(payload)}::jsonb) as written`,
    );
    written += result.rows[0]?.written ?? 0;
  }
  return written;
}

/** A market figure (ADR 0034); the value as an exact decimal string. */
export interface MarketMetricRecord {
  venue: string;
  metric: string;
  subject: string;
  value: string;
  at: Date;
}

const METRICS_PER_CALL = 1000;

/**
 * Writes market figures at the hour each was measured, replacing the figure of an hour already
 * stored; returns the rows written.
 */
export function recordMarketMetrics(db: Executor, metrics: readonly MarketMetricRecord[]): Promise<number> {
  return writeMarketMetrics(
    db,
    metrics,
    (payload) => sql`select app.record_market_metrics(${payload}::jsonb) as written`,
  );
}

/**
 * Adds market figures to the figure of their hour (SM-2h: totals counted from a stream a little at
 * a time, such as liquidations); returns the rows written.
 */
export function addMarketMetrics(db: Executor, metrics: readonly MarketMetricRecord[]): Promise<number> {
  return writeMarketMetrics(db, metrics, (payload) => sql`select app.add_market_metrics(${payload}::jsonb) as written`);
}

async function writeMarketMetrics(
  db: Executor,
  metrics: readonly MarketMetricRecord[],
  call: (payload: string) => SQL,
): Promise<number> {
  let written = 0;
  for (let i = 0; i < metrics.length; i += METRICS_PER_CALL) {
    const payload = metrics.slice(i, i + METRICS_PER_CALL).map((m) => ({
      venue: m.venue,
      metric: m.metric,
      subject: m.subject,
      value: m.value,
      at: m.at.toISOString(),
    }));
    const result = await db.execute<{ written: number }>(call(JSON.stringify(payload)));
    written += result.rows[0]?.written ?? 0;
  }
  return written;
}

/** An incentive campaign (block 3h); decimals as exact strings. */
export interface CampaignRecord {
  id: string;
  chainId: string;
  name: string;
  action: 'lend' | 'pool' | 'hold' | 'stake';
  protocol: string | null;
  protocolName: string | null;
  protocolUrl: string | null;
  depositSymbols: readonly string[];
  depositPrices: readonly (string | null)[];
  tvlUsd: string;
  apr: string;
  nativeApr: string | null;
  rewardSymbols: readonly string[];
  endsAt: Date | null;
  url: string | null;
}

/** Replaces every campaign of one source with its latest reading; returns the campaigns written. */
export async function replaceIncentiveCampaigns(
  db: Executor,
  source: string,
  campaigns: readonly CampaignRecord[],
): Promise<number> {
  const payload = campaigns.map((c) => ({
    id: c.id,
    chain_id: c.chainId,
    name: c.name,
    action: c.action,
    protocol: c.protocol,
    protocol_name: c.protocolName,
    protocol_url: c.protocolUrl,
    deposit_symbols: c.depositSymbols,
    deposit_prices: c.depositPrices,
    tvl_usd: c.tvlUsd,
    apr: c.apr,
    native_apr: c.nativeApr,
    reward_symbols: c.rewardSymbols,
    ends_at: c.endsAt?.toISOString() ?? null,
    url: c.url,
  }));
  const result = await db.execute<{ written: number }>(
    sql`select app.replace_incentive_campaigns(${source}, ${JSON.stringify(payload)}::jsonb) as written`,
  );
  return result.rows[0]?.written ?? 0;
}

/** What a link provider answered for a pool: its deposit page, or null when it has none. */
export interface PoolLinkRecord {
  poolId: string;
  url: string | null;
}

/**
 * Pools of one yield source to ask a deposit page for (ADR 0036): never asked first, then the ones
 * asked before `staleBefore`; the largest first.
 */
export async function poolsDueForLinks(
  db: Executor,
  poolSource: string,
  staleBefore: Date,
  limit: number,
): Promise<string[]> {
  const result = await db.execute<{ pool_id: string }>(sql`
    select p.pool_id from yield_pools p
      left join pool_links l on l.pool_id = p.pool_id
     where p.source = ${poolSource} and (l.pool_id is null or l.checked_at < ${staleBefore.toISOString()}::timestamptz)
     order by l.pool_id is not null, p.tvl_usd desc
     limit ${limit}`);
  return result.rows.map((row) => row.pool_id);
}

/** Saves the pages asked to one link source, as checked now; returns the pools saved. */
export async function savePoolLinks(db: Executor, source: string, links: readonly PoolLinkRecord[]): Promise<number> {
  const payload = links.map((l) => ({ pool_id: l.poolId, url: l.url }));
  const result = await db.execute<{ written: number }>(
    sql`select app.save_pool_links(${source}, ${JSON.stringify(payload)}::jsonb) as written`,
  );
  return result.rows[0]?.written ?? 0;
}
