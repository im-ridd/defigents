import type { AssetId, DepositSwapAlert, DepositSwapStage, DepositSwapTrouble } from '@defigents/core';
import { depositSwapsDue, raiseAlert, schema, withTenant, type Database, type DepositSwapRef } from '@defigents/db';
import { and, eq } from 'drizzle-orm';
import type { DepositSwapStore, SwapStep, SwapToFollow } from './jobs/deposit-swap-follow.ts';

const { depositSwapProgress, depositSwaps } = schema;

/** A swap ends once: longer than anybody follows one. */
const ONCE_SECONDS = 60 * 24 * 3600;

const units = (value: string | null): bigint | null => (value === null ? null : BigInt(value));
const text = (value: bigint | null): string | null => value?.toString() ?? null;

/** The swaps with a deposit address the worker follows (ADR 0056), each inside its workspace. */
export class PostgresDepositSwapStore implements DepositSwapStore {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  due(limit: number): Promise<readonly DepositSwapRef[]> {
    return depositSwapsDue(this.#db, limit);
  }

  async read({ tenantId, swapId }: DepositSwapRef): Promise<SwapToFollow | undefined> {
    const [row] = await withTenant(this.#db, { tenantId }, (tx) =>
      tx
        .select({ swap: depositSwaps, now: depositSwapProgress })
        .from(depositSwaps)
        .innerJoin(depositSwapProgress, eq(depositSwapProgress.swapId, depositSwaps.id))
        .where(eq(depositSwaps.id, swapId)),
    );
    if (row === undefined) return undefined;
    const { swap, now } = row;
    return {
      provider: swap.provider,
      sell: swap.sellAsset as AssetId,
      buy: swap.buyAsset as AssetId,
      sellAmount: BigInt(swap.sellAmount),
      expectedBuy: BigInt(swap.expectedBuy),
      seconds: swap.seconds,
      depositAddress: swap.depositAddress,
      reference: swap.reference,
      depositBefore: swap.depositBefore,
      known: {
        stage: now.stage as DepositSwapStage,
        received: units(now.received),
        refunded: units(now.refunded),
        delivered: units(now.delivered),
        depositTx: now.depositTx,
        payoutTx: now.payoutTx,
        refundTx: now.refundTx,
        trouble: now.trouble as DepositSwapTrouble | null,
      },
      seenAt: now.seenAt,
    };
  }

  async save(
    { tenantId, swapId }: DepositSwapRef,
    { progress, seenAt, changed, read, at, nextLookAt }: SwapStep,
    alert: DepositSwapAlert | undefined,
  ): Promise<void> {
    const { received, refunded, delivered, ...rest } = progress;
    await withTenant(this.#db, { tenantId }, async (tx) => {
      await tx
        .update(depositSwapProgress)
        .set({
          ...rest,
          received: text(received),
          refunded: text(refunded),
          delivered: text(delivered),
          seenAt,
          nextLookAt,
          ...(changed ? { changedAt: at } : {}),
          ...(read ? { readAt: at } : {}),
        })
        .where(and(eq(depositSwapProgress.tenantId, tenantId), eq(depositSwapProgress.swapId, swapId)));
      if (alert === undefined) return;
      const dedupKey = `deposit-swap:${swapId}:${alert.data.news}`;
      await raiseAlert(tx, alert, { dedupKey, cooldownSeconds: ONCE_SECONDS });
    });
  }
}
