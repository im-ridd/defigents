import { tenantBalanceSnapshots, withTenant, type Database, type TenantContext } from '@defigents/db';
import { decimal, type DecimalString } from '@defigents/core';
import { sql } from 'drizzle-orm';

/** One movement of a transaction (or a transaction with only its fee), oldest first. */
export interface LedgerRow {
  readonly walletId: string;
  readonly chainId: string;
  readonly hash: string;
  readonly ts: Date;
  readonly kind: string;
  readonly counterparty: string | null;
  /** Base units of the native coin the wallet paid, or null. */
  readonly fee: string | null;
  readonly feeAssetId: string;
  /** null for a transaction that moved nothing but its fee. */
  readonly assetId: string | null;
  /** Signed base units. */
  readonly delta: string | null;
}

interface Row extends Record<string, unknown> {
  wallet_id: string;
  chain_id: string;
  hash: string;
  ts: Date | string;
  kind: string;
  counterparty: string | null;
  fee: string | null;
  fee_asset_id: string;
  asset_id: string | null;
  delta: string | null;
}

/** What the profit and loss reads of the workspace (Fase 4b), under RLS. */
export class PnlRepository {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  /** Every movement and fee of the wallets in view, in time order. */
  ledger(ctx: TenantContext, walletId: string | undefined): Promise<LedgerRow[]> {
    return withTenant(this.#db, ctx, async (tx) => {
      const { rows } = await tx.execute<Row>(sql`
        SELECT t.wallet_id, t.chain_id, t.hash, t.ts, t.kind, t.counterparty, t.fee::text AS fee, t.fee_asset_id,
               m.asset_id, m.delta::text AS delta
          FROM wallet_transactions t
          LEFT JOIN wallet_movements m
            ON m.wallet_id = t.wallet_id AND m.chain_id = t.chain_id AND m.hash = t.hash
         WHERE ${walletId === undefined ? sql`true` : sql`t.wallet_id = ${walletId}`}
         ORDER BY t.ts, t.hash`);
      return rows.map((r) => ({
        walletId: r.wallet_id,
        chainId: r.chain_id,
        hash: r.hash,
        ts: new Date(r.ts),
        kind: r.kind,
        counterparty: r.counterparty,
        fee: r.fee,
        feeAssetId: r.fee_asset_id,
        assetId: r.asset_id,
        delta: r.delta,
      }));
    });
  }

  /** When each asset first showed in a snapshot of the wallets in view: the cost of coins without history. */
  firstSeen(ctx: TenantContext, walletId: string | undefined, assetIds: readonly string[]): Promise<Map<string, Date>> {
    if (assetIds.length === 0) return Promise.resolve(new Map<string, Date>());
    return withTenant(this.#db, ctx, async (tx) => {
      const { rows } = await tx.execute<{ asset_id: string; first: Date | string }>(sql`
        SELECT asset_id, min(ts) AS first FROM ${tenantBalanceSnapshots}
         WHERE asset_id IN ${[...assetIds]} AND raw > 0
           AND ${walletId === undefined ? sql`true` : sql`wallet_id = ${walletId}`}
         GROUP BY asset_id`);
      return new Map(rows.map((r) => [r.asset_id, new Date(r.first)]));
    });
  }

  /**
   * Every stored price of the assets, oldest first: global data, read in one pass (a search per
   * movement through the hypertable's chunks is far slower than the whole series of a hundred coins).
   */
  async priceSeries(assetIds: readonly string[]): Promise<Map<string, PriceSeries>> {
    if (assetIds.length === 0) return new Map();
    const { rows } = await this.#db.execute<{ asset_id: string; ts: Date | string; usd: string }>(sql`
      SELECT asset_id, ts, usd::text AS usd FROM prices WHERE asset_id IN ${[...assetIds]} ORDER BY asset_id, ts`);
    const out = new Map<string, PriceSeries>();
    for (const r of rows) {
      let series = out.get(r.asset_id);
      if (!series) {
        series = { times: [], usd: [] };
        out.set(r.asset_id, series);
      }
      series.times.push(new Date(r.ts).getTime());
      series.usd.push(decimal(r.usd));
    }
    return out;
  }
}

/** Prices of one asset, oldest first. */
export interface PriceSeries {
  readonly times: number[];
  readonly usd: DecimalString[];
}

/** The last price at or before `at`, at most `maxAgeMs` older; undefined without one. */
export function priceIn(series: PriceSeries | undefined, at: number, maxAgeMs: number): DecimalString | undefined {
  if (!series) return undefined;
  let low = 0;
  let high = series.times.length - 1;
  let found = -1;
  while (low <= high) {
    const mid = (low + high) >> 1;
    if ((series.times[mid] ?? Infinity) <= at) {
      found = mid;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }
  if (found < 0 || at - (series.times[found] ?? 0) > maxAgeMs) return undefined;
  return series.usd[found];
}
