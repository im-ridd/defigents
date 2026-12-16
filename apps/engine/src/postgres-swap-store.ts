import {
  coinDecimals,
  decimal,
  SWAP_ORDER_KINDS,
  type AssetId,
  type ChainId,
  type DecimalString,
  type SwapTriggerKind,
} from '@defigents/core';
import { raiseSwapAlert, schema, withTenant, type Database } from '@defigents/db';
import { and, asc, eq, inArray } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { OpenSwapStatus, SentSwap, StoredSwap, SwapEnd, SwapStore, SwapTrigger } from './swap-store.ts';
import type { WalletRef } from './store.ts';

const { swapOrders: swaps, assets } = schema;
const sellAssets = alias(assets, 'sell_assets');
const buyAssets = alias(assets, 'buy_assets');

const OPEN: readonly OpenSwapStatus[] = ['armed', 'pending', 'approving', 'sent'];

function openStatusOf(text: string): OpenSwapStatus {
  const status = OPEN.find((s) => s === text);
  if (status === undefined) throw new Error(`not an open swap status: ${text}`);
  return status;
}

function triggerOf(row: typeof swaps.$inferSelect): SwapTrigger | null {
  const kind = SWAP_ORDER_KINDS.find((k) => k === row.kind);
  if (kind === undefined) throw new Error(`unknown swap kind: ${row.kind}`);
  if (kind === 'market' || row.triggerPrice === null) return null;
  return { kind: kind satisfies SwapTriggerKind, price: decimal(row.triggerPrice), missedAt: row.missedAt };
}

type Row = typeof swaps.$inferSelect & { sellDecimals: number | null; buyDecimals: number | null };

function storedOf(row: Row): StoredSwap {
  return {
    id: row.id,
    chain: row.chain as ChainId,
    sell: row.sellAsset as AssetId,
    buy: row.buyAsset as AssetId,
    amount: BigInt(row.sellAmount),
    minBuy: BigInt(row.minBuy),
    slippageBps: row.slippageBps,
    sellDecimals: row.sellDecimals ?? coinDecimals(row.sellAsset),
    buyDecimals: row.buyDecimals ?? coinDecimals(row.buyAsset),
    trigger: triggerOf(row),
    mandateId: row.mandateId,
    status: openStatusOf(row.status),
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
        .select({ swap: swaps, sellDecimals: sellAssets.decimals, buyDecimals: buyAssets.decimals })
        .from(swaps)
        .leftJoin(sellAssets, eq(sellAssets.id, swaps.sellAsset))
        .leftJoin(buyAssets, eq(buyAssets.id, swaps.buyAsset))
        .where(and(eq(swaps.walletId, ref.walletId), inArray(swaps.status, [...OPEN])))
        .orderBy(asc(swaps.createdAt), asc(swaps.id)),
    );
    return rows.map((r) => storedOf({ ...r.swap, sellDecimals: r.sellDecimals, buyDecimals: r.buyDecimals }));
  }

  trigger(ref: WalletRef, id: string, seen: DecimalString, at: Date): Promise<boolean> {
    return this.#moveAndTell(
      ref,
      id,
      'armed',
      { status: 'pending', triggeredAt: at, triggeredPrice: seen },
      'triggered',
    );
  }

  rearm(ref: WalletRef, id: string, at: Date): Promise<boolean> {
    return this.#moveAndTell(ref, id, 'pending', { status: 'armed', missedAt: at }, 'missed');
  }

  async #moveAndTell(
    ref: WalletRef,
    id: string,
    from: OpenSwapStatus,
    change: Partial<typeof swaps.$inferInsert>,
    stage: 'triggered' | 'missed',
  ): Promise<boolean> {
    return withTenant(this.#db, ref, async (tx) => {
      const [moved] = await tx
        .update(swaps)
        .set({ ...change, updatedAt: new Date() })
        .where(and(eq(swaps.id, id), eq(swaps.walletId, ref.walletId), eq(swaps.status, from)))
        .returning({ id: swaps.id });
      if (!moved) return false;
      await raiseSwapAlert(tx, id, stage);
      return true;
    });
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
        .where(and(eq(swaps.id, id), eq(swaps.walletId, ref.walletId), inArray(swaps.status, [...OPEN])))
        .returning({ id: swaps.id });
      if (!ended) return false;
      if (end.status !== 'cancelled') await raiseSwapAlert(tx, id, end.status, end.reason);
      return true;
    });
  }

  async #move(
    ref: WalletRef,
    id: string,
    from: OpenSwapStatus,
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
