import { withTenant, type Database, type TenantContext } from '@defigents/db';
import { decimal, type DecimalString } from '@defigents/core';
import { sql } from 'drizzle-orm';
import { pgArray } from './pg-array.ts';
import { inScope, type WalletScope } from './wallet-scope.ts';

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
  ledger(ctx: TenantContext, scope: WalletScope): Promise<LedgerRow[]> {
    return withTenant(this.#db, ctx, async (tx) => {
      const { rows } = await tx.execute<Row>(sql`
        SELECT t.wallet_id, t.chain_id, t.hash, t.ts, t.kind, t.counterparty, t.fee::text AS fee, t.fee_asset_id,
               m.asset_id, m.delta::text AS delta
          FROM wallet_transactions t
          LEFT JOIN wallet_movements m
            ON m.wallet_id = t.wallet_id AND m.chain_id = t.chain_id AND m.hash = t.hash
         WHERE ${inScope(sql`t.wallet_id`, scope)}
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

  /**
   * When each asset first showed in a snapshot of the wallets in view: the cost of coins without
   * history. One index search per wallet and asset, not a read of every snapshot.
   */
  firstSeen(ctx: TenantContext, scope: WalletScope, assetIds: readonly string[]): Promise<Map<string, Date>> {
    if (assetIds.length === 0) return Promise.resolve(new Map<string, Date>());
    return withTenant(this.#db, ctx, async (tx) => {
      const { rows } = await tx.execute<{ asset_id: string; first: Date | string }>(sql`
        WITH scope AS MATERIALIZED (SELECT v.id FROM wallets v WHERE ${inScope(sql`v.id`, scope)})
        SELECT a.asset_id, min(f.ts) AS first
          FROM unnest(${pgArray(assetIds)}::text[]) AS a(asset_id) CROSS JOIN scope v CROSS JOIN LATERAL (
            SELECT b.ts FROM tenant_balance_snapshots b
             WHERE b.wallet_id = v.id AND b.asset_id = a.asset_id AND b.raw > 0
             ORDER BY b.ts LIMIT 1
          ) f
         GROUP BY a.asset_id`);
      return new Map(rows.map((r) => [r.asset_id, new Date(r.first)]));
    });
  }

  /**
   * The stored prices the moments asked need, oldest first: for each asset, the last price up to each
   * of its moments, and the latest one. Global data, read in one pass (a search per movement through
   * the hypertable's chunks is far slower), but the database keeps only the last price between two
   * moments: prices are stored every 15 minutes, and the whole series (760,000 rows on 2026-12-22)
   * filled the API's memory.
   */
  async priceSeries(needs: PriceNeeds): Promise<Map<string, PriceSeries>> {
    const asked = needs.entries();
    if (asked.length === 0) return new Map();
    // A price at exactly a moment belongs to it: hence the microsecond (moments are in milliseconds).
    const { rows } = await this.#db.execute<{ asset_id: string; ts: Date | string; usd: string }>(sql`
      WITH needs AS (
        SELECT asset_id, array_agg(at ORDER BY at) AS moments
          FROM unnest(
            ${pgArray(asked.map(([assetId]) => assetId))}::text[],
            ${pgArray(asked.map(([, at]) => new Date(at).toISOString()))}::timestamptz[]
          ) AS n(asset_id, at)
         GROUP BY asset_id
      )
      SELECT p.asset_id, max(p.ts) AS ts, last(p.usd, p.ts)::text AS usd
        FROM prices p JOIN needs n ON n.asset_id = p.asset_id
       GROUP BY p.asset_id, width_bucket(date_trunc('milliseconds', p.ts) - interval '1 microsecond', n.moments)
       ORDER BY 1, 2`);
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

/** The moments whose price is needed, per asset; the same moment counts once. */
export class PriceNeeds {
  readonly #moments = new Map<string, Set<number>>();

  add(assetId: string, at: Date): this {
    const known = this.#moments.get(assetId);
    if (known) known.add(at.getTime());
    else this.#moments.set(assetId, new Set([at.getTime()]));
    return this;
  }

  /** Every (asset, moment in milliseconds) asked. */
  entries(): [assetId: string, at: number][] {
    return [...this.#moments].flatMap(([assetId, moments]) =>
      [...moments].map((at): [string, number] => [assetId, at]),
    );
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
