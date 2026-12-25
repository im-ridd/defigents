import { log } from '../log.ts';

/**
 * A periodic job that skips its turn while its previous run is still going, answering 0 at once.
 * Runs that pile up (a slow round, those left behind by a restart) would read the same things
 * again and keep every place of the queue, with the other jobs waiting. One worker process runs
 * these jobs (ADR 0008), so the check stays in memory.
 */
export function oneAtATime(job: string, run: () => Promise<number>): () => Promise<number> {
  let running = false;
  return async () => {
    if (running) {
      log.info('periodic job skipped: its previous run is still going', { job });
      return 0;
    }
    running = true;
    try {
      return await run();
    } finally {
      running = false;
    }
  };
}
