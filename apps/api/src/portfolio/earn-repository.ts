import { withTenant, type Database, type TenantContext } from '@defigents/db';
import { sql, type SQL } from 'drizzle-orm';
import { CONTENT_REWARD_TYPES } from './income-sources.ts';
import { inScope, type WalletScope } from './wallet-scope.ts';

/** One income movement: a day's total of one reward type. */
export interface RewardRow {
  readonly day: string;
  readonly walletId: string;
  readonly chainId: string;
  readonly hash: string;
  /** The paying account, for delegation payouts. */
  readonly counterparty: string | null;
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
  counterparty: string | null;
  asset_id: string;
  delta: string;
  decimals: number | null;
  symbol: string | null;
  usd: string | null;
}

/** `value NOT IN (...)`; true for an empty list (SQL has none). */
function notIn(value: SQL, items: readonly string[]): SQL {
  if (items.length === 0) return sql`TRUE`;
  return sql`${value} NOT IN (${sql.join(
    items.map((i) => sql`${i}`),
    sql`, `,
  )})`;
}

/** Reads behind the earn view (Fase 3, blocks 3b and 3d). Tenant data under RLS; prices are global. */
export class EarnRepository {
  readonly #db: Database;
  readonly #excluded: readonly string[];

  constructor(db: Database, excludedRewardTypes: readonly string[] = CONTENT_REWARD_TYPES) {
    this.#db = db;
    this.#excluded = excludedRewardTypes;
  }

  /** Rewards that count as income: every type but content rewards (`virtual-<type>-<day>`). */
  #isIncome(scope: WalletScope): SQL {
    const type = sql`split_part(t.hash, '-', 2)`;
    const inView = inScope(sql`t.wallet_id`, scope);
    return sql`t.kind = 'reward' AND ${notIn(type, this.#excluded)} AND ${inView}`;
  }

  rewards(ctx: TenantContext, from: Date, scope: WalletScope): Promise<RewardRow[]> {
    return withTenant(this.#db, ctx, async (tx) => {
      const { rows } = await tx.execute<Row>(sql`
        SELECT to_char(t.ts AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS day, t.wallet_id, t.chain_id, t.hash,
               t.counterparty, m.asset_id, m.delta::text AS delta, a.decimals, a.symbol,
               coalesce(
                 (SELECT p.usd::text FROM prices p WHERE p.asset_id = m.asset_id
                    AND p.ts < date_trunc('day', t.ts AT TIME ZONE 'UTC') AT TIME ZONE 'UTC' + interval '1 day'
                  ORDER BY p.ts DESC LIMIT 1),
                 (SELECT p.usd::text FROM prices p WHERE p.asset_id = m.asset_id ORDER BY p.ts ASC LIMIT 1)
               ) AS usd
        FROM wallet_transactions t
        JOIN wallet_movements m USING (wallet_id, chain_id, hash)
        LEFT JOIN assets a ON a.id = m.asset_id
        WHERE t.ts >= ${from} AND ${this.#isIncome(scope)}
        ORDER BY t.ts`);
      return rows.map((r) => ({
        day: r.day,
        walletId: r.wallet_id,
        chainId: r.chain_id,
        hash: r.hash,
        counterparty: r.counterparty,
        assetId: r.asset_id,
        delta: BigInt(r.delta),
        decimals: r.decimals,
        symbol: r.symbol,
        usd: r.usd,
      }));
    });
  }

  /** Time of the first income of the wallets in view, for the `all` range. */
  firstReward(ctx: TenantContext, scope: WalletScope): Promise<Date | null> {
    return withTenant(this.#db, ctx, async (tx) => {
      const { rows } = await tx.execute<{ first: Date | string | null }>(sql`
        SELECT min(t.ts) AS first FROM wallet_transactions t WHERE ${this.#isIncome(scope)}`);
      const first = rows[0]?.first ?? null;
      if (first === null) return null;
      return first instanceof Date ? first : new Date(first);
    });
  }
}
