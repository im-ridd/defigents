import type { AssetId, ChainId } from '@defigents/core';
import { raiseSwapAlert, schema, withTenant, type Database } from '@defigents/db';
import { and, asc, eq, inArray } from 'drizzle-orm';
import type { LiveSwapStatus, SentSwap, StoredSwap, SwapEnd, SwapStore } from './swap-store.ts';
import type { WalletRef } from './store.ts';

const { swapOrders: swaps } = schema;

const LIVE: readonly LiveSwapStatus[] = ['pending', 'approving', 'sent'];

function liveStatusOf(text: string): LiveSwapStatus {
  const status = LIVE.find((s) => s === text);
  if (status === undefined) throw new Error(`not a live swap status: ${text}`);
  return status;
}

function storedOf(row: typeof swaps.$inferSelect): StoredSwap {
  return {
    id: row.id,
    chain: row.chain as ChainId,
    sell: row.sellAsset as AssetId,
    buy: row.buyAsset as AssetId,
    amount: BigInt(row.sellAmount),
    minBuy: BigInt(row.minBuy),
    slippageBps: row.slippageBps,
    mandateId: row.mandateId,
    status: liveStatusOf(row.status),
    approveTxHash: row.approveTxHash,
    approveSentAt: row.approveSentAt,
    txHash: row.txHash,
    sentAt: row.sentAt,
    expiresAt: row.expiresAt,
    cancelRequested: row.cancelRequestedAt !== null,
  };
}

export class PostgresSwapStore implements SwapStore {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  async liveSwaps(ref: WalletRef): Promise<StoredSwap[]> {
    const rows = await withTenant(this.#db, ref, (tx) =>
      tx
        .select()
        .from(swaps)
        .where(and(eq(swaps.walletId, ref.walletId), inArray(swaps.status, [...LIVE])))
        .orderBy(asc(swaps.createdAt), asc(swaps.id)),
    );
    return rows.map(storedOf);
  }

  approving(ref: WalletRef, id: string, hash: string, sentAt: Date): Promise<boolean> {
    return this.#move(ref, id, 'pending', {
      status: 'approving',
      approveTxHash: hash,
      approveSentAt: sentAt,
    });
  }

  backToPending(ref: WalletRef, id: string): Promise<boolean> {
    return this.#move(ref, id, 'approving', { status: 'pending' });
  }

  sent(ref: WalletRef, id: string, sent: SentSwap): Promise<boolean> {
    return this.#move(ref, id, 'pending', {
      status: 'sent',
      txHash: sent.hash,
      sentAt: sent.sentAt,
      provider: sent.provider,
      router: sent.router,
      routeMinBuy: sent.routeMinBuy.toString(),
      fee: sent.fee.toString(),
    });
  }

  async finish(ref: WalletRef, id: string, end: SwapEnd): Promise<boolean> {
    return withTenant(this.#db, ref, async (tx) => {
      const now = new Date();
      const [ended] = await tx
        .update(swaps)
        .set({ status: end.status, reason: end.reason, updatedAt: now, finishedAt: now })
        .where(and(eq(swaps.id, id), eq(swaps.walletId, ref.walletId), inArray(swaps.status, [...LIVE])))
        .returning({ id: swaps.id });
      if (!ended) return false;
      if (end.status !== 'cancelled') await raiseSwapAlert(tx, id, end.status, end.reason);
      return true;
    });
  }

  async #move(
    ref: WalletRef,
    id: string,
    from: LiveSwapStatus,
    change: Partial<typeof swaps.$inferInsert>,
  ): Promise<boolean> {
    const moved = await withTenant(this.#db, ref, (tx) =>
      tx
        .update(swaps)
        .set({ ...change, updatedAt: new Date() })
        .where(and(eq(swaps.id, id), eq(swaps.walletId, ref.walletId), eq(swaps.status, from)))
        .returning({ id: swaps.id }),
    );
    return moved.length > 0;
  }
}
