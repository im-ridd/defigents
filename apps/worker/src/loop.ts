import type { Database } from '@defigents/db';
import { errorText } from './log.ts';
import { noteJobRun } from './job-status.ts';

const QUEUE = 'loops';

export interface Loop {
  /** Its name among the jobs of the worker. */
  readonly job: string;
  readonly everyMs: number;
  /** Returns how many things it did: a round that finds nothing leaves no trace. */
  readonly round: () => Promise<number>;
}

/**
 * Does something for as long as the worker runs, on its own: a queue full of long jobs must not delay it. Never two
 * rounds at once. Returns how to stop it.
 */
export function startLoop(db: Database, { job, everyMs, round }: Loop): () => void {
  let running = false;
  const once = async (): Promise<void> => {
    const startedAt = new Date();
    const note = (ok: boolean, result: number | null, error: string | null): void => {
      noteJobRun(db, { job, queue: QUEUE, startedAt, finishedAt: new Date(), ok, result, error });
    };
    try {
      const done = await round();
      if (done > 0) note(true, done, null);
    } catch (error) {
      note(false, null, errorText(error));
    }
  };
  const timer = setInterval(() => {
    if (running) return;
    running = true;
    void once().finally(() => {
      running = false;
    });
  }, everyMs);
  return () => {
    clearInterval(timer);
  };
}
