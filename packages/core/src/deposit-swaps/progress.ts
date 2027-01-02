import type { AssetId } from '../ids/caip.ts';
import { isSignedRoute } from './providers.ts';

/**
 * What happened to a swap once its deposit address was shown (ADR 0056): the service tells it, we only ask.
 * It is looked up by deposit address, as a service may give the swap another name when it prices it again; by its name
 * where every swap has the same address.
 */

export const DEPOSIT_SWAP_STAGES = [
  /** Nothing reached the address yet. */
  'waiting',
  /** Less than agreed arrived: a service gives it back by itself, an address of ours waits a little for the rest. */
  'incomplete',
  /** The deposit was seen, and is not swapped yet. */
  'received',
  'swapping',
  /** It could not be swapped, and the refund is on its way. */
  'refunding',
  'delivered',
  'refunded',
  /** It went wrong and nothing more happens by itself: the user must write to the service. */
  'failed',
  /** Nothing ever arrived, and we stopped looking. */
  'expired',
] as const;
export type DepositSwapStage = (typeof DEPOSIT_SWAP_STAGES)[number];

/** Why a swap did not go through, in the few cases worth telling apart. */
export const DEPOSIT_SWAP_TROUBLES = [
  'price-moved',
  'wrong-amount',
  'wrong-coin',
  'too-late',
  'blocked',
  'refund-stuck',
  'other',
] as const;
export type DepositSwapTrouble = (typeof DEPOSIT_SWAP_TROUBLES)[number];

export interface DepositSwapProgress {
  readonly stage: DepositSwapStage;
  /** Base units of the coin sent that the service received, and gave back. Null while not known. */
  readonly received: bigint | null;
  readonly refunded: bigint | null;
  /** Base units of the coin bought that reached the recipient. */
  readonly delivered: bigint | null;
  readonly depositTx: string | null;
  readonly payoutTx: string | null;
  readonly refundTx: string | null;
  readonly trouble: DepositSwapTrouble | null;
}

export const WAITING: DepositSwapProgress = {
  stage: 'waiting',
  received: null,
  refunded: null,
  delivered: null,
  depositTx: null,
  payoutTx: null,
  refundTx: null,
  trouble: null,
};

/** The swap as it was opened: what a service needs to find it again. */
export interface FollowedDepositSwap {
  readonly sell: AssetId;
  readonly buy: AssetId;
  readonly depositAddress: string;
  /** The swap's name at the service, where the address is not its own. */
  readonly reference: string;
}

export interface DepositSwapFollower {
  readonly id: string;
  /** Where the swap stands now. Never `expired`: that is ours to say. */
  progress(swap: FollowedDepositSwap): Promise<DepositSwapProgress>;
}

const BEFORE_DEPOSIT: ReadonlySet<DepositSwapStage> = new Set(['waiting', 'expired']);
const OVER: ReadonlySet<DepositSwapStage> = new Set(['delivered', 'refunded', 'expired']);
/** On its way: the user expects news. */
const MOVING: ReadonlySet<DepositSwapStage> = new Set(['received', 'swapping', 'refunding']);

/** Nothing more can happen: nobody looks again. */
export const isOver = (stage: DepositSwapStage): boolean => OVER.has(stage);
/** The address took a deposit: it is good for one only, so it is no longer shown. */
export const hasDeposit = (stage: DepositSwapStage): boolean => !BEFORE_DEPOSIT.has(stage);
/** The rest of a deposit can still be sent: only an address of ours waits for it (ADR 0063). */
export const awaitsRest = (provider: string, stage: DepositSwapStage): boolean =>
  stage === 'incomplete' && isSignedRoute(provider);

/**
 * What is known after a new look. A service that answers `waiting` after it told of a deposit has lost
 * sight of it for a moment, and a figure it no longer gives is still true.
 */
export function advance(known: DepositSwapProgress, seen: DepositSwapProgress): DepositSwapProgress {
  if (isOver(known.stage) || (seen.stage === 'waiting' && hasDeposit(known.stage))) return known;
  return {
    stage: seen.stage,
    received: seen.received ?? known.received,
    refunded: seen.refunded ?? known.refunded,
    delivered: seen.delivered ?? known.delivered,
    depositTx: seen.depositTx ?? known.depositTx,
    payoutTx: seen.payoutTx ?? known.payoutTx,
    refundTx: seen.refundTx ?? known.refundTx,
    trouble: seen.trouble ?? known.trouble,
  };
}

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** Past the time to send, a deposit may still be confirming: this long it is looked for as often. */
const LATE_DEPOSIT_MS = 4 * HOUR;
/** NEAR Intents keeps an address three days longer than it is asked to: nothing can arrive after this. */
const LAST_DEPOSIT_MS = 4 * DAY;
/** Whatever is still open then is between the user and the service. */
const GIVE_UP_MS = 30 * DAY;
const BUSY_MS = 2 * HOUR;

export interface FollowedTimes {
  /** Until when the address was shown. */
  readonly depositBefore: Date;
  /** When the deposit was first seen; null before. */
  readonly seenAt: Date | null;
}

/** When to look again, in milliseconds from now; null when there is no point in it. */
export function lookAgainIn(stage: DepositSwapStage, times: FollowedTimes, now: Date): number | null {
  if (isOver(stage)) return null;
  const past = now.getTime() - times.depositBefore.getTime();
  if (past > GIVE_UP_MS) return null;
  if (stage === 'failed') return 30 * MINUTE;
  if (stage === 'waiting') {
    if (past > LAST_DEPOSIT_MS) return null;
    return past > LATE_DEPOSIT_MS ? 10 * MINUTE : 20 * SECOND;
  }
  const since = now.getTime() - (times.seenAt ?? now).getTime();
  return since > BUSY_MS ? 5 * MINUTE : 15 * SECOND;
}

/** The deposit was seen long ago for how long the service said it takes, and there is no end yet. */
export function isLate(
  stage: DepositSwapStage,
  seenAt: Date | null,
  estimatedSeconds: number | null,
  now: Date,
): boolean {
  if (!MOVING.has(stage) || seenAt === null) return false;
  return now.getTime() - seenAt.getTime() > Math.max(BUSY_MS, 4 * SECOND * (estimatedSeconds ?? 0));
}

/** Services that work the price out again when the deposit arrives, instead of holding the one promised. */
const REPRICES: ReadonlySet<string> = new Set(['relay']);
/** Whether the least that arrives may still change until the deposit is there. */
export const pricedOnArrival = (provider: string): boolean => REPRICES.has(provider);

/** Services whose address is the same for everybody: the last figures of the amount tell them whose deposit it is. */
const TOLD_BY_AMOUNT: ReadonlySet<string> = new Set(['thorchain']);
/** Whether any other amount, even a larger one, is not recognised as the deposit of this swap. */
export const needsExactAmount = (provider: string): boolean => TOLD_BY_AMOUNT.has(provider);

/** What the user is told of a change; a swap that starts moving is told once, with its deposit. */
export type DepositSwapNews = 'received' | 'incomplete' | 'refunding' | 'delivered' | 'refunded' | 'failed';

export function newsOf(before: DepositSwapStage, after: DepositSwapStage): DepositSwapNews | null {
  if (before === after || after === 'waiting' || after === 'expired') return null;
  if (after !== 'received' && after !== 'swapping') return after;
  return MOVING.has(before) ? null : 'received';
}
