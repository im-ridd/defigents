import type { AssetId, ChainId, DecimalString, SwapTriggerKind } from '@defigents/core';
import type { WalletRef } from './store.ts';

/**
 * The swaps of a wallet as the engine keeps them (Agents 3-8b, ADR 0042): written by the API with
 * their one-time mandate, moved on by the engine. Every change checks the status it leaves, so a
 * swap never moves twice.
 */

export type LiveSwapStatus = 'pending' | 'approving' | 'sent';
/** The swaps the engine looks after: armed orders (3-9) and those on their way. */
export type OpenSwapStatus = 'armed' | LiveSwapStatus;
export type FinalSwapStatus = 'confirmed' | 'failed' | 'cancelled' | 'expired';

/** A synthetic order (Agents 3-9): the price that fires it and its last miss. */
export interface SwapTrigger {
  readonly kind: SwapTriggerKind;
  /** The other token per priced token (the one sold, or bought by a limit buy). */
  readonly price: DecimalString;
  /** When it was last reached without a route at the worst price. */
  readonly missedAt: Date | null;
}

export interface StoredSwap {
  readonly id: string;
  readonly chain: ChainId;
  readonly sell: AssetId;
  readonly buy: AssetId;
  /** Base units of `sell`. */
  readonly amount: bigint;
  /** The least it must give (base units of `buy`), as in its mandate. */
  readonly minBuy: bigint;
  readonly slippageBps: number;
  /** Decimals of each side, when known (to read a quote as a price). */
  readonly sellDecimals: number | undefined;
  readonly buyDecimals: number | undefined;
  /** Null for a swap done at once. */
  readonly trigger: SwapTrigger | null;
  /** Null once the mandate is gone: nothing can be signed for it any more. */
  readonly mandateId: string | null;
  readonly status: OpenSwapStatus;
  readonly approveTxHash: string | null;
  readonly approveSentAt: Date | null;
  readonly txHash: string | null;
  readonly sentAt: Date | null;
  readonly expiresAt: Date;
  readonly cancelRequested: boolean;
}

/** The swap that was signed, before it is broadcast. */
export interface SentSwap {
  readonly hash: string;
  readonly sentAt: Date;
  readonly provider: string;
  readonly router: string;
  readonly routeMinBuy: bigint;
  readonly fee: bigint;
}

export interface SwapEnd {
  readonly status: FinalSwapStatus;
  /** Why it failed or expired, in words for the user. */
  readonly reason: string | null;
}

export interface SwapStore {
  /** Swaps not final yet (armed included), oldest first. */
  liveSwaps(ref: WalletRef): Promise<StoredSwap[]>;
  /** From `armed`: its price was reached (`seen`); it tells the members, in one transaction. */
  trigger(ref: WalletRef, id: string, seen: DecimalString, at: Date): Promise<boolean>;
  /** From `pending`: reached, but no route gives the worst price; it waits armed again and tells once. */
  rearm(ref: WalletRef, id: string, at: Date): Promise<boolean>;
  /** From `pending`: the approval was signed and is about to leave. */
  approving(ref: WalletRef, id: string, hash: string, sentAt: Date): Promise<boolean>;
  /** From `approving`: the approval is done (or never arrived), the swap asks its route again. */
  backToPending(ref: WalletRef, id: string): Promise<boolean>;
  /** From `pending`: the swap was signed and is about to leave. */
  sent(ref: WalletRef, id: string, sent: SentSwap): Promise<boolean>;
  /** Ends a live swap and tells the members (not of a cancel), in one transaction. */
  finish(ref: WalletRef, id: string, end: SwapEnd): Promise<boolean>;
}
