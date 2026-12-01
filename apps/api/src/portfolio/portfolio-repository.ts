import { decimal, type DecimalString } from '@defigents/core';
import { schema, withTenant, type Database, type TenantContext } from '@defigents/db';
import { inArray, sql, type SQL } from 'drizzle-orm';
import { displayLogoUrl } from './logo-url.ts';
import type { AssetMeta, ChainState, Holding } from './valuation.ts';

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
  bucket: Date | string | null;
}

interface PriceRow extends Record<string, unknown> {
  asset_id: string;
  usd: string;
  bucket: Date | string | null;
}

const toDate = (value: Date | string): Date => (value instanceof Date ? value : new Date(value));

/** Optional `<keyword> r.wallet_id = …` filter: one wallet's page, or the whole workspace. */
function onlyWallet(keyword: SQL, walletId: string | undefined): SQL {
  return walletId === undefined ? sql`` : sql`${keyword} r.wallet_id = ${walletId}`;
}

/**
 * Postgres array literal sent as ONE parameter (Drizzle expands JS arrays into `($1, $2…)` lists,
 * which `unnest` cannot take). Values are uuids and ISO timestamps, quoted and escaped anyway.
 */
function pgArray(values: readonly string[]): string {
  const quoted = values.map((v) => '"' + v.replaceAll('\\', '\\\\').replaceAll('"', '\\"') + '"');
  return '{' + quoted.join(',') + '}';
}

/**
 * For each (wallet, chain): the latest snapshot run that COVERED that chain (ADR 0008), and the
 * balances recorded at that instant for assets of that chain. A chain whose last run failed keeps
 * the previous values. LEFT JOIN: a covered chain without balances still counts (it holds nothing).
 */
function latestState(walletId: string | undefined): SQL {
  return sql`
  WITH latest AS (
    SELECT DISTINCT ON (r.wallet_id, c.chain) r.wallet_id, c.chain, r.ts
    FROM balance_snapshot_runs r CROSS JOIN LATERAL unnest(r.covered) AS c(chain)
    ${onlyWallet(sql`WHERE`, walletId)}
    ORDER BY r.wallet_id, c.chain, r.ts DESC
  )
  SELECT l.wallet_id, l.chain, b.asset_id, b.raw::text AS raw, b.decimals::int AS decimals, l.ts
  FROM latest l
  LEFT JOIN tenant_balance_snapshots b
    ON b.wallet_id = l.wallet_id AND b.ts = l.ts AND starts_with(b.asset_id, l.chain || '/')`;
}

export interface CurrentHoldings {
  holdings: Holding[];
  /** Oldest of the latest snapshots across wallets and chains. */
  asOf: Date | null;
}

export interface HistoryWindow {
  from: Date;
  to: Date;
  /** Bucket width as a Postgres interval, e.g. `1 day`. */
  step: string;
  /** Alignment of the buckets. */
  origin: Date;
}

export interface HistoryData {
  states: (Omit<ChainState, 'bucket'> & { bucketStart: Date | null })[];
}

/** Reads behind the portfolio views. Tenant data runs under RLS; prices and metadata are global. */
export class PortfolioRepository {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  /** Latest holdings of the workspace, or of one wallet. */
  current(ctx: TenantContext, walletId?: string): Promise<CurrentHoldings> {
    return withTenant(this.#db, ctx, async (tx) => {
      const { rows } = await tx.execute<HoldingRow>(latestState(walletId));
      const asOf = rows.reduce<Date | null>((oldest, r) => {
        const ts = toDate(r.ts);
        return oldest === null || ts < oldest ? ts : oldest;
      }, null);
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
      return { holdings, asOf };
    });
  }

  walletLabels(ctx: TenantContext): Promise<Map<string, string>> {
    return withTenant(this.#db, ctx, async (tx) => {
      const rows = await tx.select({ id: wallets.id, label: wallets.label }).from(wallets).orderBy(wallets.createdAt);
      return new Map(rows.map((r) => [r.id, r.label]));
    });
  }

  async latestPrices(assetIds: readonly string[]): Promise<Map<string, DecimalString>> {
    if (assetIds.length === 0) return new Map();
    const { rows } = await this.#db.execute<PriceRow>(sql`
      SELECT DISTINCT ON (asset_id) asset_id, usd::text AS usd, NULL AS bucket
      FROM prices WHERE asset_id IN ${[...assetIds]}
      ORDER BY asset_id, ts DESC`);
    return new Map(rows.map((r) => [r.asset_id, decimal(r.usd)]));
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
  history(ctx: TenantContext, window: HistoryWindow, walletId?: string): Promise<HistoryData> {
    return withTenant(this.#db, ctx, async (tx) => {
      const { rows: picks } = await tx.execute<StateRow>(sql`
        WITH runs AS (
          SELECT r.wallet_id, c.chain, r.ts,
                 CASE WHEN r.ts < ${window.from} THEN NULL
                      ELSE date_bin(${window.step}::interval, r.ts, ${window.origin}::timestamptz) END AS bucket
          FROM balance_snapshot_runs r CROSS JOIN LATERAL unnest(r.covered) AS c(chain)
          WHERE r.ts <= ${window.to} ${onlyWallet(sql`AND`, walletId)}
        )
        SELECT DISTINCT ON (wallet_id, chain, bucket) wallet_id, chain, ts, bucket
        FROM runs ORDER BY wallet_id, chain, bucket, ts DESC`);
      if (picks.length === 0) return { states: [] };
      const { rows: balances } = await tx.execute<HoldingRow>(sql`
        SELECT b.wallet_id, b.asset_id, b.raw::text AS raw, b.decimals::int AS decimals, b.ts, '' AS chain
        FROM tenant_balance_snapshots b
        WHERE (b.wallet_id, b.ts) IN (
          SELECT * FROM unnest(${pgArray(picks.map((p) => p.wallet_id))}::uuid[], ${pgArray(picks.map((p) => toDate(p.ts).toISOString()))}::timestamptz[])
        )`);
      const at = Map.groupBy(balances, (b) => `${b.wallet_id}|${toDate(b.ts).toISOString()}`);
      return {
        states: picks.map((p) => ({
          walletId: p.wallet_id,
          chainId: p.chain,
          bucketStart: p.bucket === null ? null : toDate(p.bucket),
          balances: (at.get(`${p.wallet_id}|${toDate(p.ts).toISOString()}`) ?? [])
            .filter((b) => b.asset_id?.startsWith(`${p.chain}/`) === true && b.raw !== null && b.decimals !== null)
            .map((b) => ({ assetId: b.asset_id ?? '', raw: BigInt(b.raw ?? '0'), decimals: b.decimals ?? 0 })),
        })),
      };
    });
  }

  /** Last price of each asset in each bucket, plus the last one before the window (bucket null). */
  async priceHistory(
    assetIds: readonly string[],
    window: HistoryWindow,
  ): Promise<{ assetId: string; bucketStart: Date | null; usd: DecimalString }[]> {
    if (assetIds.length === 0) return [];
    const { rows } = await this.#db.execute<PriceRow>(sql`
      WITH p AS (
        SELECT asset_id, usd, ts,
               CASE WHEN ts < ${window.from} THEN NULL
                    ELSE date_bin(${window.step}::interval, ts, ${window.origin}::timestamptz) END AS bucket
        FROM prices WHERE asset_id IN ${[...assetIds]} AND ts <= ${window.to}
      )
      SELECT DISTINCT ON (asset_id, bucket) asset_id, usd::text AS usd, bucket
      FROM p ORDER BY asset_id, bucket, ts DESC`);
    return rows.map((r) => ({
      assetId: r.asset_id,
      bucketStart: r.bucket === null ? null : toDate(r.bucket),
      usd: decimal(r.usd),
    }));
  }
}
