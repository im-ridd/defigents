import { withTenant, type Database, type TenantContext } from '@defigents/db';
import { sql } from 'drizzle-orm';

/** One reward movement: a day's total of one type, for one asset. */
export interface RewardRow {
  readonly day: string;
  readonly walletId: string;
  readonly chainId: string;
  readonly hash: string;
  readonly assetId: string;
  readonly delta: bigint;
  readonly decimals: number | null;
  readonly symbol: string | null;
  /** The asset's price at the end of that day (or the first one after, when none is older). */
  readonly usd: string | null;
}

interface Row extends Record<string, unknown> {
  day: string;
  wallet_id: string;
  chain_id: string;
  hash: string;
  asset_id: string;
  delta: string;
  decimals: number | null;
  symbol: string | null;
  usd: string | null;
}

/** Reads behind the earn view (Fase 3, block 3b). Tenant data under RLS; prices are global. */
export class EarnRepository {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  rewards(ctx: TenantContext, from: Date, walletId?: string): Promise<RewardRow[]> {
    const onlyWallet = walletId === undefined ? sql`` : sql`AND t.wallet_id = ${walletId}`;
    return withTenant(this.#db, ctx, async (tx) => {
      const { rows } = await tx.execute<Row>(sql`
        SELECT to_char(t.ts AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS day, t.wallet_id, t.chain_id, t.hash,
               m.asset_id, m.delta::text AS delta, a.decimals, a.symbol,
               coalesce(
                 (SELECT p.usd::text FROM prices p WHERE p.asset_id = m.asset_id
                    AND p.ts < date_trunc('day', t.ts AT TIME ZONE 'UTC') AT TIME ZONE 'UTC' + interval '1 day'
                  ORDER BY p.ts DESC LIMIT 1),
                 (SELECT p.usd::text FROM prices p WHERE p.asset_id = m.asset_id ORDER BY p.ts ASC LIMIT 1)
               ) AS usd
        FROM wallet_transactions t
        JOIN wallet_movements m USING (wallet_id, chain_id, hash)
        LEFT JOIN assets a ON a.id = m.asset_id
        WHERE t.kind = 'reward' AND t.ts >= ${from} ${onlyWallet}
        ORDER BY t.ts`);
      return rows.map((r) => ({
        day: r.day,
        walletId: r.wallet_id,
        chainId: r.chain_id,
        hash: r.hash,
        assetId: r.asset_id,
        delta: BigInt(r.delta),
        decimals: r.decimals,
        symbol: r.symbol,
        usd: r.usd,
      }));
    });
  }

  /** Time of the first reward of the workspace (or of one wallet), for the `all` range. */
  firstReward(ctx: TenantContext, walletId?: string): Promise<Date | null> {
    const onlyWallet = walletId === undefined ? sql`` : sql`AND t.wallet_id = ${walletId}`;
    return withTenant(this.#db, ctx, async (tx) => {
      const { rows } = await tx.execute<{ first: Date | string | null }>(sql`
        SELECT min(t.ts) AS first FROM wallet_transactions t WHERE t.kind = 'reward' ${onlyWallet}`);
      const first = rows[0]?.first ?? null;
      if (first === null) return null;
      return first instanceof Date ? first : new Date(first);
    });
  }
}
