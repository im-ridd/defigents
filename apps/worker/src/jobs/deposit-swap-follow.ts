import {
  advanceDepositSwap,
  amount,
  decimal,
  depositSwapNews,
  formatUnits,
  hasDeposit,
  isLateDepositSwap,
  lookAgainIn,
  roundDecimal,
  swapServiceName,
  type AssetId,
  type DepositSwapCoin,
  type DepositSwapAlert,
  type DepositSwapFollower,
  type DepositSwapProgress,
  type FollowedDepositSwap,
} from '@defigents/core';
import type { DepositSwapRef } from '@defigents/db';
import type { Clock } from '@defigents/providers';
import { errorText, log } from '../log.ts';
import { within } from './within.ts';

/**
 * Follows the swaps opened with a deposit address (ADR 0056) by asking their service: what changed is saved and
 * told in the same transaction. Nothing here can touch the funds, nor the address.
 */

export interface SwapToFollow extends FollowedDepositSwap {
  readonly provider: string;
  readonly sellAmount: bigint;
  readonly expectedBuy: bigint;
  /** As the service estimated them, from the deposit to the delivery. */
  readonly seconds: number | null;
  readonly depositBefore: Date;
  readonly known: DepositSwapProgress;
  /** When the deposit was first seen. */
  readonly seenAt: Date | null;
}

export interface SwapStep {
  readonly progress: DepositSwapProgress;
  readonly seenAt: Date | null;
  readonly changed: boolean;
  /** Whether the service answered this time. */
  readonly read: boolean;
  readonly at: Date;
  readonly nextLookAt: Date | null;
}

export interface DepositSwapStore {
  due(limit: number): Promise<readonly DepositSwapRef[]>;
  read(ref: DepositSwapRef): Promise<SwapToFollow | undefined>;
  /** Saves the step, with the message that tells it when there is one. */
  save(ref: DepositSwapRef, step: SwapStep, alert: DepositSwapAlert | undefined): Promise<void>;
}

type CoinOf = (asset: AssetId) => DepositSwapCoin | undefined;

export interface FollowDeps {
  readonly store: DepositSwapStore;
  readonly followers: readonly DepositSwapFollower[];
  readonly coin: CoinOf;
  readonly clock: Pick<Clock, 'now'>;
  /** Milliseconds a service has to answer; for the tests. */
  readonly patienceMs?: number;
}

const ROUND = 20;
const PATIENCE_MS = 15_000;
/** A service that did not answer is given a moment. */
const AFTER_FAILURE_MS = 60_000;
/** More places than anybody reads in a message. */
const SHOWN_DECIMALS = 8;

function money(coin: DepositSwapCoin | undefined, units: bigint, withNetwork: boolean): string {
  if (coin === undefined) return 'some coins';
  const whole = roundDecimal(decimal(formatUnits(amount(units, coin.decimals))), SHOWN_DECIMALS);
  const short = `${whole} ${coin.symbol}`;
  return withNetwork ? `${short} on ${coin.network}` : short;
}

function alertOf(swap: SwapToFollow, step: SwapStep, coin: CoinOf): DepositSwapAlert | undefined {
  const { progress, seenAt, at } = step;
  const { stage, delivered, refunded, trouble } = progress;
  const news =
    depositSwapNews(swap.known.stage, stage) ?? (isLateDepositSwap(stage, seenAt, swap.seconds, at) ? 'late' : null);
  if (news === null) return undefined;
  const [sold, bought] = [coin(swap.sell), coin(swap.buy)];
  return {
    kind: 'swap.progress',
    data: {
      news,
      service: swapServiceName(swap.provider),
      sent: money(sold, swap.sellAmount, true),
      promised: money(bought, swap.expectedBuy, true),
      arrived: delivered === null ? null : money(bought, delivered, false),
      refunded: refunded === null ? null : money(sold, refunded, false),
      trouble,
    },
  };
}

/** The step after a look; without an answer only time went by. */
function stepOf(swap: SwapToFollow, seen: DepositSwapProgress | undefined, at: Date): SwapStep {
  const known = seen === undefined ? swap.known : advanceDepositSwap(swap.known, seen);
  const seenAt = swap.seenAt ?? (hasDeposit(known.stage) ? at : null);
  const wait = lookAgainIn(known.stage, { depositBefore: swap.depositBefore, seenAt }, at);
  // Nothing came in all the time it could.
  const progress = wait === null && known.stage === 'waiting' ? { ...known, stage: 'expired' as const } : known;
  const pause = seen === undefined ? AFTER_FAILURE_MS : 0;
  return {
    progress,
    seenAt,
    changed: progress.stage !== swap.known.stage,
    read: seen !== undefined,
    at,
    nextLookAt: wait === null ? null : new Date(at.getTime() + Math.max(wait, pause)),
  };
}

/** One look at one swap; false when its service did not answer. */
async function lookAt(deps: FollowDeps, ref: DepositSwapRef): Promise<boolean> {
  const swap = await deps.store.read(ref);
  if (swap === undefined) return true;
  let seen: DepositSwapProgress | undefined;
  try {
    const follower = deps.followers.find((f) => f.id === swap.provider);
    if (follower === undefined) throw new Error('nobody follows this service');
    seen = await within(deps.patienceMs ?? PATIENCE_MS, follower.progress(swap));
  } catch (error) {
    log.warn('deposit swap not followed', { swap: ref.swapId, provider: swap.provider, error: errorText(error) });
  }
  const step = stepOf(swap, seen, new Date(deps.clock.now()));
  await deps.store.save(ref, step, alertOf(swap, step, deps.coin));
  return seen !== undefined;
}

/**
 * Asks about the swaps whose time has come; one that fails never stops the others. Returns how many were
 * followed, and throws when none could be, so that the operator hears of a service that is down.
 */
export async function followDepositSwaps(deps: FollowDeps): Promise<number> {
  const due = await deps.store.due(ROUND);
  const looks = await Promise.allSettled(due.map((ref) => lookAt(deps, ref)));
  for (const look of looks) {
    if (look.status === 'rejected') log.error('deposit swap not saved', { error: errorText(look.reason) });
  }
  const followed = looks.filter((look) => look.status === 'fulfilled' && look.value).length;
  if (due.length > 0 && followed === 0) throw new Error('no open swap could be followed');
  return followed;
}
