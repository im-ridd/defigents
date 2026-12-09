import type { AssetId, Price } from '@defigents/core';
import { listWalletRefs, recordPrices, schema, withTenant, type Database } from '@defigents/db';
import { inArray, sql } from 'drizzle-orm';

/** What the price backfill needs from storage (block 4d); tests use an in-memory one. */
export interface PriceHistoryStore {
  /**
   * Non-spam assets that ever moved in a wallet (fees included), with the time of their first
   * movement. Assets a wallet holds beyond what its history explains (older than the provider
   * reaches, or never moved since) start at that wallet's first transaction on their chain instead:
   * the chart holds their balance back to there, never before, and needs their price there.
   */
  assetStarts(): Promise<Map<AssetId, Date>>;
  /** Oldest price stored for each asset; assets never priced are absent. */
  earliestPrices(assets: readonly AssetId[]): Promise<Map<AssetId, Date>>;
  savePrices(prices: readonly Price[]): Promise<void>;
}

const ROWS_PER_INSERT = 500;

/** PriceHistoryStore on Postgres: tenant data read tenant by tenant inside `withTenant` (ADR 0004). */
export class PostgresPriceHistoryStore implements PriceHistoryStore {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  async assetStarts(): Promise<Map<AssetId, Date>> {
    const tenants = new Set((await listWalletRefs(this.#db)).map((r) => r.tenantId));
    const starts = new Map<AssetId, Date>();
    for (const tenantId of tenants) {
      const { rows } = await withTenant(this.#db, { tenantId }, (tx) =>
        tx.execute<{ asset_id: string; first: string | Date }>(sql`
          WITH moved AS (
            SELECT m.wallet_id, m.chain_id, m.asset_id, m.delta, t.ts
              FROM wallet_movements m
              JOIN wallet_transactions t USING (wallet_id, chain_id, hash)
            UNION ALL
            SELECT wallet_id, chain_id, fee_asset_id, -fee, ts FROM wallet_transactions WHERE fee IS NOT NULL
          ), latest AS (
            SELECT DISTINCT ON (wallet_id) wallet_id, ts FROM balance_snapshot_runs ORDER BY wallet_id, ts DESC
          ), nets AS (
            SELECT wallet_id, asset_id, sum(delta) AS net FROM moved GROUP BY wallet_id, asset_id
          ), firsts AS (
            SELECT wallet_id, chain_id, min(ts) AS first FROM moved GROUP BY wallet_id, chain_id
          ), unexplained AS (
            -- CAIP-19 ids start with their chain's CAIP-2 id.
            SELECT b.asset_id, f.first
              FROM tenant_balance_snapshots b
              JOIN latest l ON l.wallet_id = b.wallet_id AND l.ts = b.ts
              JOIN firsts f ON f.wallet_id = b.wallet_id AND f.chain_id = split_part(b.asset_id, '/', 1)
              LEFT JOIN nets n ON n.wallet_id = b.wallet_id AND n.asset_id = b.asset_id
             WHERE b.raw > coalesce(n.net, 0)
          )
          SELECT asset_id, min(first) AS first FROM (
            SELECT asset_id, ts AS first FROM moved
            UNION ALL
            SELECT asset_id, first FROM unexplained
          ) starts GROUP BY asset_id`),
      );
      for (const row of rows) {
        const first = new Date(row.first);
        const id = row.asset_id as AssetId;
        const known = starts.get(id);
        if (known === undefined || first < known) starts.set(id, first);
      }
    }
    if (starts.size === 0) return starts;
    const spam = await this.#db
      .select({ id: schema.assets.id })
      .from(schema.assets)
      .where(sql`${schema.assets.spam} = true AND ${inArray(schema.assets.id, [...starts.keys()])}`);
    for (const { id } of spam) starts.delete(id as AssetId);
    return starts;
  }

  async earliestPrices(assets: readonly AssetId[]): Promise<Map<AssetId, Date>> {
    if (assets.length === 0) return new Map();
    const { rows } = await this.#db.execute<{ asset_id: string; first: string | Date }>(sql`
      SELECT asset_id, min(ts) AS first FROM prices WHERE asset_id IN ${[...assets]} GROUP BY asset_id`);
    return new Map(rows.map((r) => [r.asset_id as AssetId, new Date(r.first)]));
  }

  async savePrices(prices: readonly Price[]): Promise<void> {
    const records = prices.map((p) => ({
      assetId: p.assetId,
      ts: p.provenance.fetchedAt,
      usd: p.usd,
      source: p.provenance.source,
    }));
    for (let i = 0; i < records.length; i += ROWS_PER_INSERT) {
      await recordPrices(this.#db, records.slice(i, i + ROWS_PER_INSERT));
    }
  }
}
