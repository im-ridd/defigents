import { decimal, type DecimalString } from '@defigents/core';
import { schema, withTenant, type Database, type TenantContext, type Transaction } from '@defigents/db';
import { inArray, sql, type SQL } from 'drizzle-orm';
import { displayLogoUrl } from './logo-url.ts';
import type { ChainReading } from './freshness.ts';
import type { AssetMeta, ChainState, Holding } from './valuation.ts';
import { pgArray } from './pg-array.ts';
import { inScope, type WalletScope } from './wallet-scope.ts';

const { assets, chains, wallets } = schema;

interface HoldingRow extends Record<string, unknown> {
  wallet_id: string;
  chain: string;
  asset_id: string | null;
  raw: string | null;
  decimals: number | null;
  ts: Date | string;
}

interface StateRow extends Record<string, unknown> {
  wallet_id: string;
  chain: string;
  ts: Date | string;
  bucket: Timestamp | null;
}

interface CandleRow extends Record<string, unknown> {
  open: string;
  high: string;
  low: string;
  close: string;
  bucket: Timestamp | null;
}

interface PriceRow extends Record<string, unknown> {
  asset_id: string;
  usd: string;
  bucket: Timestamp | null;
}

type Timestamp = Date | string;

/** How far before a chart window its opening prices are looked for. */
const CARRY_IN = '30 days';

const toDate = (value: Timestamp): Date => (value instanceof Date ? value : new Date(value));

/** Open, high, low and close of one bucket of a price chart; bucketStart null is the last one before the window. */
export interface BucketRow {
  readonly bucketStart: Date | null;
  readonly open: DecimalString;
  readonly high: DecimalString;
  readonly low: DecimalString;
  readonly close: DecimalString;
}

/** Chains switched off for everyone: no longer read, so their last balances say nothing about today. */
const OFF_CHAINS = sql`SELECT id FROM chains WHERE NOT enabled`;

/** `<keyword>` and the condition on `r.wallet_id` that keeps the wallets in view. */
const RUN_WALLET = sql`r.wallet_id`;
function onlyScope(keyword: SQL, scope: WalletScope): SQL {
  return sql`${keyword} ${inScope(RUN_WALLET, scope)}`;
}

/**
 * For each (wallet, chain): the latest snapshot run that COVERED that chain (ADR 0008), and the
 * balances recorded at that instant for assets of that chain. A chain whose last run failed keeps
 * the previous values; one switched off is left out (the charts keep its past). LEFT JOIN: a covered
 * chain without balances still counts (it holds nothing).
 *
 * The balances are looked up run by run (LATERAL, and OFFSET 0 so that it stays one): joined
 * directly, the planner read every snapshot of the workspace, half a second for 23 wallets
 * (583,000 rows on 2026-12-22) and more every hour.
 */
function latestState(scope: WalletScope): SQL {
  return sql`
  WITH latest AS MATERIALIZED (
    SELECT r.wallet_id, c.chain, max(r.ts) AS ts
    FROM balance_snapshot_runs r CROSS JOIN LATERAL unnest(r.covered) AS c(chain)
    ${onlyScope(sql`WHERE`, scope)} AND c.chain NOT IN (${OFF_CHAINS})
    GROUP BY 1, 2
  ), held AS MATERIALIZED (
    SELECT u.wallet_id, u.ts, s.asset_id, s.raw, s.decimals
    FROM (SELECT DISTINCT wallet_id, ts FROM latest) u CROSS JOIN LATERAL (
      SELECT b.asset_id, b.raw, b.decimals FROM tenant_balance_snapshots b
       WHERE b.wallet_id = u.wallet_id AND b.ts = u.ts OFFSET 0
    ) s
  )
  SELECT l.wallet_id, l.chain, b.asset_id, b.raw::text AS raw, b.decimals::int AS decimals, l.ts
  FROM latest l
  LEFT JOIN held b
    ON b.wallet_id = l.wallet_id AND b.ts = l.ts AND starts_with(b.asset_id, l.chain || '/')
  ORDER BY 1, 2, 3`;
}

export interface CurrentHoldings {
  holdings: Holding[];
  /** When each network was last read, with or without balances: one entry per (wallet, chain). */
  readings: ChainReading[];
}

export interface HistoryWindow {
  from: Date;
  to: Date;
  /** Bucket width as a Postgres interval, e.g. `1 day`. */
  step: string;
  /** Alignment of the buckets. */
  origin: Date;
}

type BucketedState = Omit<ChainState, 'bucket'> & { bucketStart: Date | null };

export interface HistoryData {
  states: BucketedState[];
}

export interface PastData {
  anchors: BucketedState[];
  /** `walletId|chainId` of the histories read down to the first transaction. */
  complete: Set<string>;
  /** `walletId|chainId` of every history started (complete or not); networks no provider reads have none. */
  started: Set<string>;
  flows: {
    walletId: string;
    chainId: string;
    assetId: string;
    bucketStart: Date | null;
    delta: bigint;
    /** False when some transaction in it could not be read entirely. */
    complete: boolean;
  }[];
}

interface FlowRow extends Record<string, unknown> {
  wallet_id: string;
  chain_id: string;
  asset_id: string;
  bucket: Timestamp | null;
  delta: string;
  complete: boolean;
}

/**
 * Balances of each picked (wallet, run) for the assets of its chain that have a price: the others
 * (most of a busy wallet's) add nothing to a past value. One lookup per run, as in latestState.
 */
async function balancesAt(
  tx: Transaction,
  picks: readonly StateRow[],
): Promise<(pick: StateRow) => ChainState['balances']> {
  const { rows } = await tx.execute<HoldingRow>(sql`
    WITH runs AS MATERIALIZED (
      SELECT DISTINCT wallet_id, ts FROM unnest(
        ${pgArray(picks.map((p) => p.wallet_id))}::uuid[],
        ${pgArray(picks.map((p) => toDate(p.ts).toISOString()))}::timestamptz[]
      ) AS p(wallet_id, ts)
    )
    SELECT r.wallet_id, s.asset_id, s.raw::text AS raw, s.decimals::int AS decimals, r.ts, '' AS chain
    FROM runs r CROSS JOIN LATERAL (
      SELECT b.asset_id, b.raw, b.decimals FROM tenant_balance_snapshots b
       WHERE b.wallet_id = r.wallet_id AND b.ts = r.ts OFFSET 0
    ) s
    WHERE EXISTS (SELECT 1 FROM latest_prices l WHERE l.asset_id = s.asset_id)`);
  const at = Map.groupBy(rows, (b) => `${b.wallet_id}|${toDate(b.ts).toISOString()}`);
  return (p) =>
    (at.get(`${p.wallet_id}|${toDate(p.ts).toISOString()}`) ?? [])
      .filter((b) => b.asset_id?.startsWith(`${p.chain}/`) === true && b.raw !== null && b.decimals !== null)
      .map((b) => ({ assetId: b.asset_id ?? '', raw: BigInt(b.raw ?? '0'), decimals: b.decimals ?? 0 }));
}

/** Reads behind the portfolio views. Tenant data runs under RLS; prices and metadata are global. */
export class PortfolioRepository {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  /** Latest holdings of the wallets in view. */
  current(ctx: TenantContext, scope: WalletScope): Promise<CurrentHoldings> {
    return withTenant(this.#db, ctx, async (tx) => {
      const { rows } = await tx.execute<HoldingRow>(latestState(scope));
      const readings = new Map(
        rows.map((r) => [`${r.wallet_id}|${r.chain}`, { chainId: r.chain, readAt: toDate(r.ts) }]),
      );
      const holdings = rows.flatMap((r) =>
        r.asset_id === null || r.raw === null || r.decimals === null
          ? []
          : [
              {
                walletId: r.wallet_id,
                chainId: r.chain,
                assetId: r.asset_id,
                raw: BigInt(r.raw),
                decimals: r.decimals,
                ts: toDate(r.ts),
              },
            ],
      );
      return { holdings, readings: [...readings.values()] };
    });
  }

  /** Labels of the wallets in view, oldest first; a wallet of another workspace is not there (RLS). */
  walletLabels(ctx: TenantContext, scope: WalletScope): Promise<Map<string, string>> {
    return withTenant(this.#db, ctx, async (tx) => {
      const rows = await tx
        .select({ id: wallets.id, label: wallets.label })
        .from(wallets)
        .where(inScope(wallets.id, scope))
        .orderBy(wallets.createdAt);
      return new Map(rows.map((r) => [r.id, r.label]));
    });
  }

  async latestPrices(assetIds: readonly string[]): Promise<Map<string, DecimalString>> {
    if (assetIds.length === 0) return new Map();
    const { rows } = await this.#db.execute<PriceRow>(sql`
      SELECT asset_id, usd::text AS usd, NULL AS bucket FROM latest_prices WHERE asset_id IN ${[...assetIds]}`);
    return new Map(rows.map((r) => [r.asset_id, decimal(r.usd)]));
  }

  /**
   * Each asset's last price at `at`, only when it is at most `maxAgeMs` older: a price from much
   * earlier would make "the last 24 hours" a longer period.
   */
  async pricesAt(assetIds: readonly string[], at: Date, maxAgeMs: number): Promise<Map<string, DecimalString>> {
    if (assetIds.length === 0) return new Map();
    const from = new Date(at.getTime() - maxAgeMs);
    const { rows } = await this.#db.execute<PriceRow>(sql`
      SELECT DISTINCT ON (asset_id) asset_id, usd::text AS usd, NULL AS bucket
        FROM prices
       WHERE asset_id IN ${[...assetIds]} AND ts <= ${at} AND ts > ${from}
       ORDER BY asset_id, ts DESC`);
    return new Map(rows.map((r) => [r.asset_id, decimal(r.usd)]));
  }

  /**
   * Each asset's price at the start of `hour` from the providers' hourly candles (ADR 0021): the
   * exchange's or the price feed's own record, rather than our readings. Assets without that
   * candle are absent.
   */
  async candleOpensAt(assetIds: readonly string[], hour: Date): Promise<Map<string, DecimalString>> {
    if (assetIds.length === 0) return new Map();
    const { rows } = await this.#db.execute<{ asset_id: string; open: string }>(sql`
      SELECT asset_id, open::text AS open FROM price_candles
       WHERE interval = '1h' AND start_at = ${hour} AND asset_id IN ${[...assetIds]}`);
    return new Map(rows.map((r) => [r.asset_id, decimal(r.open)]));
  }

  async assetMeta(assetIds: readonly string[]): Promise<Map<string, AssetMeta>> {
    if (assetIds.length === 0) return new Map();
    const rows = await this.#db
      .select({ id: assets.id, symbol: assets.symbol, name: assets.name, logoUrl: assets.logoUrl, spam: assets.spam })
      .from(assets)
      .where(inArray(assets.id, [...assetIds]));
    return new Map(rows.map(({ id, ...meta }) => [id, { ...meta, logoUrl: displayLogoUrl(meta.logoUrl) }]));
  }

  async chainNames(): Promise<Map<string, string>> {
    const rows = await this.#db.select({ id: chains.id, name: chains.name }).from(chains);
    return new Map(rows.map((r) => [r.id, r.name]));
  }

  /**
   * States for a history chart: per (wallet, chain), the last covered run of each bucket in the
   * window, plus the last one before it (bucketStart null = carried in), with their balances.
   */
  history(ctx: TenantContext, window: HistoryWindow, scope: WalletScope): Promise<HistoryData> {
    return withTenant(this.#db, ctx, async (tx) => {
      const { rows: picks } = await tx.execute<StateRow>(sql`
        WITH runs AS (
          SELECT r.wallet_id, c.chain, r.ts,
                 CASE WHEN r.ts < ${window.from} THEN NULL
                      ELSE date_bin(${window.step}::interval, r.ts, ${window.origin}::timestamptz) END AS bucket
          FROM balance_snapshot_runs r CROSS JOIN LATERAL unnest(r.covered) AS c(chain)
          WHERE r.ts <= ${window.to} ${onlyScope(sql`AND`, scope)}
        )
        SELECT DISTINCT ON (wallet_id, chain, bucket) wallet_id, chain, ts, bucket
        FROM runs ORDER BY wallet_id, chain, bucket, ts DESC`);
      if (picks.length === 0) return { states: [] };
      const balances = await balancesAt(tx, picks);
      return {
        states: picks.map((p) => ({
          walletId: p.wallet_id,
          chainId: p.chain,
          bucketStart: p.bucket === null ? null : toDate(p.bucket),
          balances: balances(p),
        })),
      };
    });
  }

  /**
   * What rebuilds the past value (block 4d): per (wallet, chain) the anchor with its balances,
   * whether its history is complete, and the net flows up to the anchor (movements, fees as
   * negative) per asset and bucket of the window. With a complete history the anchor is the latest
   * covered snapshot the history had already read when it was taken, so a wrong early reading (a
   * provider that missed an address type) never shapes the past; otherwise it is the first one.
   */
  past(ctx: TenantContext, window: HistoryWindow, scope: WalletScope): Promise<PastData> {
    return withTenant(this.#db, ctx, async (tx) => {
      const { rows: picks } = await tx.execute<StateRow>(sql`
        WITH runs AS (
          SELECT r.wallet_id, c.chain, r.ts
          FROM balance_snapshot_runs r CROSS JOIN LATERAL unnest(r.covered) AS c(chain)
          ${onlyScope(sql`WHERE`, scope)}
        ), firsts AS (
          SELECT DISTINCT ON (wallet_id, chain) wallet_id, chain, ts FROM runs ORDER BY wallet_id, chain, ts ASC
        ), synced AS (
          SELECT DISTINCT ON (r.wallet_id, r.chain) r.wallet_id, r.chain, r.ts
          FROM runs r JOIN history_sync s ON s.wallet_id = r.wallet_id AND s.chain_id = r.chain
          WHERE s.complete AND r.ts <= s.synced_at
          ORDER BY r.wallet_id, r.chain, r.ts DESC
        ), anchors AS (
          SELECT f.wallet_id, f.chain, coalesce(s.ts, f.ts) AS ts
          FROM firsts f LEFT JOIN synced s ON s.wallet_id = f.wallet_id AND s.chain = f.chain
        )
        SELECT wallet_id, chain, ts,
               CASE WHEN ts < ${window.from} THEN NULL
                    ELSE date_bin(${window.step}::interval, ts, ${window.origin}::timestamptz) END AS bucket
        FROM anchors`);
      if (picks.length === 0)
        return { anchors: [], complete: new Set<string>(), started: new Set<string>(), flows: [] };
      const balances = await balancesAt(tx, picks);
      const inView = onlyScope(sql`WHERE`, scope);
      const { rows: synced } = await tx.execute<{ wallet_id: string; chain_id: string; complete: boolean }>(sql`
        SELECT wallet_id, chain_id, complete FROM history_sync r ${inView}`);
      const { rows: flows } = await tx.execute<FlowRow>(sql`
        WITH anchors AS (
          SELECT * FROM unnest(
            ${pgArray(picks.map((p) => p.wallet_id))}::uuid[],
            ${pgArray(picks.map((p) => p.chain))}::text[],
            ${pgArray(picks.map((p) => toDate(p.ts).toISOString()))}::timestamptz[]
          ) AS a(wallet_id, chain_id, ts)
        ), moved AS (
          SELECT t.wallet_id, t.chain_id, m.asset_id, t.ts, m.delta, t.complete
            FROM wallet_transactions t JOIN wallet_movements m USING (wallet_id, chain_id, hash)
          UNION ALL
          SELECT t.wallet_id, t.chain_id, t.fee_asset_id, t.ts, -t.fee, t.complete
            FROM wallet_transactions t WHERE t.fee IS NOT NULL
        )
        SELECT f.wallet_id, f.chain_id, f.asset_id,
               CASE WHEN f.ts < ${window.from} THEN NULL
                    ELSE date_bin(${window.step}::interval, f.ts, ${window.origin}::timestamptz) END AS bucket,
               sum(f.delta)::text AS delta, bool_and(f.complete) AS complete
        FROM moved f JOIN anchors a ON a.wallet_id = f.wallet_id AND a.chain_id = f.chain_id AND f.ts <= a.ts
        GROUP BY 1, 2, 3, 4`);
      return {
        anchors: picks.map((p) => ({
          walletId: p.wallet_id,
          chainId: p.chain,
          bucketStart: p.bucket === null ? null : toDate(p.bucket),
          balances: balances(p),
        })),
        complete: new Set(synced.filter((r) => r.complete).map((r) => `${r.wallet_id}|${r.chain_id}`)),
        started: new Set(synced.map((r) => `${r.wallet_id}|${r.chain_id}`)),
        flows: flows.map((f) => ({
          walletId: f.wallet_id,
          chainId: f.chain_id,
          assetId: f.asset_id,
          bucketStart: f.bucket === null ? null : toDate(f.bucket),
          delta: BigInt(f.delta),
          complete: f.complete,
        })),
      };
    });
  }

  /**
   * Open, high, low and close of one asset per bucket of the window, plus the last price before it
   * (bucketStart null). TimescaleDB's first() and last() keep it a single hash aggregate.
   */
  async priceCandles(assetId: string, window: HistoryWindow): Promise<BucketRow[]> {
    const { rows } = await this.#db.execute<CandleRow>(sql`
      SELECT first(usd, ts)::text AS open, max(usd)::text AS high, min(usd)::text AS low, last(usd, ts)::text AS close,
             CASE WHEN ts < ${window.from} THEN NULL
                  ELSE date_bin(${window.step}::interval, ts, ${window.origin}::timestamptz) END AS bucket
      FROM prices WHERE asset_id = ${assetId} AND ts <= ${window.to}
        AND ts >= ${window.from}::timestamptz - ${CARRY_IN}::interval
      GROUP BY bucket`);
    return rows.map((r) => ({
      bucketStart: r.bucket === null ? null : toDate(r.bucket),
      open: decimal(r.open),
      high: decimal(r.high),
      low: decimal(r.low),
      close: decimal(r.close),
    }));
  }

  /**
   * The same from the stored candles of the coin charts (ADR 0021): hourly or daily candles of the
   * exchange or the price feed, aggregated per bucket, with the source of the newest one.
   */
  async chartCandles(
    assetId: string,
    window: HistoryWindow,
    interval: '1h' | '1d',
  ): Promise<{ rows: BucketRow[]; source: string | null }> {
    const { rows } = await this.#db.execute<CandleRow & { source: string }>(sql`
      SELECT first(open, start_at)::text AS open, max(high)::text AS high, min(low)::text AS low,
             last(close, start_at)::text AS close, last(source, start_at) AS source,
             CASE WHEN start_at < ${window.from} THEN NULL
                  ELSE date_bin(${window.step}::interval, start_at, ${window.origin}::timestamptz) END AS bucket
      FROM price_candles WHERE asset_id = ${assetId} AND interval = ${interval} AND start_at <= ${window.to}
        AND start_at >= ${window.from}::timestamptz - ${CARRY_IN}::interval
      GROUP BY bucket ORDER BY bucket NULLS FIRST`);
    return {
      rows: rows.map((r) => ({
        bucketStart: r.bucket === null ? null : toDate(r.bucket),
        open: decimal(r.open),
        high: decimal(r.high),
        low: decimal(r.low),
        close: decimal(r.close),
      })),
      source: rows.at(-1)?.source ?? null,
    };
  }

  /** Time of the oldest price or daily candle of an asset (the `all` range of its chart). */
  async firstPrice(assetId: string): Promise<Date | null> {
    const { rows } = await this.#db.execute<{ first: Date | string | null }>(sql`
      SELECT least(
        (SELECT min(ts) FROM prices WHERE asset_id = ${assetId}),
        (SELECT min(start_at) FROM price_candles WHERE asset_id = ${assetId} AND interval = '1d')
      ) AS first`);
    const first = rows[0]?.first ?? null;
    return first === null ? null : toDate(first);
  }

  /** Time of the oldest transaction or snapshot of the wallets in view. */
  firstActivity(ctx: TenantContext, scope: WalletScope): Promise<Date | null> {
    return withTenant(this.#db, ctx, async (tx) => {
      const { rows } = await tx.execute<{ first: Date | string | null }>(sql`
        SELECT least(
          (SELECT min(r.ts) FROM wallet_transactions r ${onlyScope(sql`WHERE`, scope)}),
          (SELECT min(r.ts) FROM balance_snapshot_runs r ${onlyScope(sql`WHERE`, scope)})
        ) AS first`);
      const first = rows[0]?.first ?? null;
      return first === null ? null : toDate(first);
    });
  }

  async assetDecimals(assetIds: readonly string[]): Promise<Map<string, number>> {
    if (assetIds.length === 0) return new Map();
    const rows = await this.#db
      .select({ id: assets.id, decimals: assets.decimals })
      .from(assets)
      .where(inArray(assets.id, [...assetIds]));
    return new Map(rows.flatMap((r) => (r.decimals === null ? [] : [[r.id, r.decimals] as const])));
  }

  /**
   * Last price of each asset in each bucket, plus the last one before the window (bucket null),
   * looked for in the CARRY_IN before it (daily prices are backfilled, so one is always there):
   * a search of its own per asset, not to read 30 days of prices for the last of them.
   */
  async priceHistory(
    assetIds: readonly string[],
    window: HistoryWindow,
  ): Promise<{ assetId: string; bucketStart: Date | null; usd: DecimalString }[]> {
    if (assetIds.length === 0) return [];
    // TimescaleDB's last(): a hash aggregate, several times faster than DISTINCT ON over the rows.
    const { rows } = await this.#db.execute<PriceRow>(sql`
      SELECT asset_id, last(usd, ts)::text AS usd,
             date_bin(${window.step}::interval, ts, ${window.origin}::timestamptz) AS bucket
      FROM prices WHERE asset_id IN ${[...assetIds]} AND ts <= ${window.to} AND ts >= ${window.from}
      GROUP BY 1, 3
      UNION ALL
      SELECT a.asset_id, c.usd::text AS usd, NULL AS bucket
      FROM unnest(${pgArray([...assetIds])}::text[]) AS a(asset_id) CROSS JOIN LATERAL (
        SELECT p.usd FROM prices p
         WHERE p.asset_id = a.asset_id AND p.ts < ${window.from}
           AND p.ts >= ${window.from}::timestamptz - ${CARRY_IN}::interval
         ORDER BY p.ts DESC LIMIT 1
      ) c`);
    return rows.map((r) => ({
      assetId: r.asset_id,
      bucketStart: r.bucket === null ? null : toDate(r.bucket),
      usd: decimal(r.usd),
    }));
  }
}
