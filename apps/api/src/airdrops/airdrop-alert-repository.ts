import type { AirdropStatus, TrackingState } from '@defigents/api-contract';
import { schema, withTenant, type Database, type TenantContext } from '@defigents/db';
import { eq } from 'drizzle-orm';
import type { AlertCard, RewardRow } from './airdrop-alerts.ts';

const { airdropAlertDismissals, airdropProjects, airdropTracking, claimableRewards, wallets } = schema;

export interface AlertsRead {
  readonly cards: AlertCard[];
  readonly dismissed: Set<string>;
  readonly rewards: RewardRow[];
}

/** What the airdrop alerts read and write (A6): the tracked cards, the dismissals, the rewards waiting. */
export class AirdropAlertRepository {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  read(ctx: TenantContext): Promise<AlertsRead> {
    return withTenant(this.#db, ctx, async (tx) => {
      const cards = await tx
        .select({
          id: airdropProjects.id,
          name: airdropProjects.name,
          status: airdropProjects.status,
          deadlines: airdropProjects.deadlines,
          state: airdropTracking.state,
        })
        .from(airdropTracking)
        .innerJoin(airdropProjects, eq(airdropProjects.id, airdropTracking.projectId));
      const dismissed = await tx.select({ key: airdropAlertDismissals.key }).from(airdropAlertDismissals);
      const rewards = await tx
        .select({
          walletId: claimableRewards.walletId,
          walletLabel: wallets.label,
          address: wallets.address,
          chainId: claimableRewards.chainId,
          assetId: claimableRewards.assetId,
          symbol: claimableRewards.symbol,
          decimals: claimableRewards.decimals,
          claimable: claimableRewards.claimable,
          pending: claimableRewards.pending,
          priceUsd: claimableRewards.priceUsd,
          checkedAt: claimableRewards.checkedAt,
        })
        .from(claimableRewards)
        .innerJoin(wallets, eq(wallets.id, claimableRewards.walletId));
      return {
        cards: cards.map((c) => ({
          ...c,
          status: c.status as AirdropStatus,
          state: c.state as TrackingState,
        })),
        dismissed: new Set(dismissed.map((d) => d.key)),
        rewards,
      };
    });
  }

  /** Dismisses an alert of the workspace; dismissing it again changes nothing. */
  async dismiss(ctx: TenantContext, key: string): Promise<void> {
    await withTenant(this.#db, ctx, (tx) =>
      tx.insert(airdropAlertDismissals).values({ tenantId: ctx.tenantId, key }).onConflictDoNothing(),
    );
  }
}
