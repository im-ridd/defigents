import { WORKER_STATUS_KEY, WORKER_STATUS_TTL_SECONDS, type WorkerStatus } from '@defigents/jobs';
import type { GateStatus } from '@defigents/providers';
import type { Redis } from 'ioredis';
import { errorText, log } from './log.ts';

/** How often the worker tells the admin page how it is doing. */
export const WORKER_STATUS_INTERVAL_MS = 60_000;

/** The worker's status as the admin page reads it (ADR 0031). */
export function workerStatus(
  now: Date,
  startedAt: Date,
  version: string,
  providers: readonly GateStatus[],
): WorkerStatus {
  return {
    at: now.toISOString(),
    startedAt: startedAt.toISOString(),
    version,
    providers: providers
      .map((p) => ({ ...p, quota: [...p.quota] }))
      .toSorted((a, b) => a.service.localeCompare(b.service)),
  };
}

/**
 * Writes the status now and every minute, and hands the providers' status to `onStatus` (the
 * operator hears about a budget used up, ADR 0043); best effort, never stops the worker. Returns a
 * stop function.
 */
export function publishWorkerStatus(
  redis: Redis,
  providers: () => Promise<GateStatus[]>,
  version: string,
  onStatus: (providers: readonly GateStatus[]) => Promise<void> = () => Promise.resolve(),
): () => void {
  const startedAt = new Date();
  const publish = async (): Promise<void> => {
    const current = await providers();
    const status = workerStatus(new Date(), startedAt, version, current);
    await redis.set(WORKER_STATUS_KEY, JSON.stringify(status), 'EX', WORKER_STATUS_TTL_SECONDS);
    await onStatus(current);
  };
  const run = (): void => {
    publish().catch((error: unknown) => {
      log.warn('worker status not published', { error: errorText(error) });
    });
  };
  run();
  const timer = setInterval(run, WORKER_STATUS_INTERVAL_MS);
  return () => {
    clearInterval(timer);
  };
}
