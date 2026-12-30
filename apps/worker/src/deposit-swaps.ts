import type { Database } from '@defigents/db';
import { followDepositSwaps, type FollowDeps } from './jobs/deposit-swap-follow.ts';
import { readOwnSwapCosts, type OwnSwapCostDeps } from './jobs/own-swap-costs.ts';
import { bookSwapReferrals, type ReferralDeps } from './jobs/swap-referrals.ts';
import { startLoop } from './loop.ts';

/** How often the swaps whose time has come are looked for: most rounds find none. */
const FOLLOW_MS = 10_000;
/** Nobody waits for the account book, nor for what the network took. */
const BOOK_MS = 60_000;

/**
 * Follows the open swaps for as long as the worker runs (ADR 0056), writes the delivered ones in the referral
 * book, and reads what our own transactions cost.
 * What is due is in the database, so a restart forgets nothing. Returns how to stop.
 */
export function startDepositSwaps(
  db: Database,
  follow: FollowDeps,
  referrals: ReferralDeps,
  costs: OwnSwapCostDeps,
): () => void {
  const stops = [
    startLoop(db, { job: 'follow-deposit-swaps', everyMs: FOLLOW_MS, round: () => followDepositSwaps(follow) }),
    startLoop(db, { job: 'book-swap-referrals', everyMs: BOOK_MS, round: () => bookSwapReferrals(referrals) }),
    startLoop(db, { job: 'read-own-swap-costs', everyMs: BOOK_MS, round: () => readOwnSwapCosts(costs) }),
  ];
  return () => {
    for (const stop of stops) stop();
  };
}
