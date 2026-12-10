import type { ClaimableReward, RewardSource } from '@defigents/core';
import { listWalletRefs, schema, withTenant, type Database } from '@defigents/db';
import { and, eq } from 'drizzle-orm';
import type { RewardStore, RewardTarget } from './jobs/reward-jobs.ts';

const EVM = 'eip155';

/** Base units as the numeric column takes them (an integer string). */
const units = (value: ClaimableReward['claimable']): string => value.raw.toString();

/** RewardStore on Postgres: each tenant's wallets read and written inside `withTenant` (ADR 0004). */
export class PostgresRewardStore implements RewardStore {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  async targets(): Promise<RewardTarget[]> {
    const tenants = new Set((await listWalletRefs(this.#db)).map((r) => r.tenantId));
    const targets: RewardTarget[] = [];
    for (const tenantId of tenants) {
      const w = schema.wallets;
      const rows = await withTenant(this.#db, { tenantId }, (tx) =>
        tx.select({ walletId: w.id, address: w.address }).from(w).where(eq(w.namespace, EVM)).orderBy(w.id),
      );
      targets.push(...rows.map((row) => ({ tenantId, ...row })));
    }
    return targets;
  }

  async save(target: RewardTarget, source: RewardSource, rewards: readonly ClaimableReward[]): Promise<void> {
    const r = schema.claimableRewards;
    const base = { tenantId: target.tenantId, walletId: target.walletId, source, checkedAt: new Date() };
    await withTenant(this.#db, { tenantId: target.tenantId }, async (tx) => {
      await tx.delete(r).where(and(eq(r.walletId, target.walletId), eq(r.source, source)));
      if (rewards.length === 0) return;
      await tx
        .insert(r)
        .values(
          rewards.map((reward) => ({
            ...base,
            chainId: reward.chainId,
            assetId: reward.assetId,
            symbol: reward.symbol,
            decimals: reward.claimable.decimals,
            claimable: units(reward.claimable),
            pending: units(reward.pending),
            priceUsd: reward.priceUsd,
          })),
        )
        .onConflictDoNothing();
    });
  }
}
