import type { Database } from '@defigents/db';
import { errorText } from './log.ts';
import { noteJobRun } from './job-status.ts';
import { followDepositSwaps, type FollowDeps } from './jobs/deposit-swap-follow.ts';

/** How often the swaps whose time has come are looked for: most rounds find none. */
const ROUND_MS = 10_000;
const JOB = 'follow-deposit-swaps';
const QUEUE = 'loops';

/**
 * Follows the open swaps for as long as the worker runs (ADR 0056), on a loop of its own: a queue full of long jobs
 * must not delay the news of a deposit. What is due is in the database, so a restart forgets nothing.
 * Returns how to stop it.
 */
export function startDepositSwaps(db: Database, deps: FollowDeps): () => void {
  let running = false;
  const round = async (): Promise<void> => {
    const startedAt = new Date();
    const note = (ok: boolean, result: number | null, error: string | null): void => {
      noteJobRun(db, { job: JOB, queue: QUEUE, startedAt, finishedAt: new Date(), ok, result, error });
    };
    try {
      const followed = await followDepositSwaps(deps);
      if (followed > 0) note(true, followed, null);
    } catch (error) {
      note(false, null, errorText(error));
    }
  };
  const timer = setInterval(() => {
    if (running) return;
    running = true;
    void round().finally(() => {
      running = false;
    });
  }, ROUND_MS);
  return () => {
    clearInterval(timer);
  };
}
