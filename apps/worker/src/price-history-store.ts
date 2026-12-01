import type { AssetId, Price } from '@defigents/core';
import { listWalletRefs, recordPrices, schema, withTenant, type Database } from '@defigents/db';
import { inArray, sql } from 'drizzle-orm';

/** What the price backfill needs from storage (block 4d); tests use an in-memory one. */
export interface PriceHistoryStore {
  /** Non-spam assets that ever moved in a wallet (fees included), with the time of their first movement. */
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
          SELECT asset_id, min(ts) AS first FROM (
            SELECT m.asset_id, t.ts
              FROM wallet_movements m
              JOIN wallet_transactions t USING (wallet_id, chain_id, hash)
            UNION ALL
            SELECT fee_asset_id, ts FROM wallet_transactions WHERE fee IS NOT NULL
          ) moved GROUP BY asset_id`),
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
