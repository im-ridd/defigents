import type { Database } from '@defigents/db';
import { DISCOVERY_QUEUE, SMART_MONEY_JOB, SMART_MONEY_QUEUE } from '@defigents/jobs';
import type { PerpAccountReader, TraderLeaderboardProvider } from '@defigents/core';
import type { Clock } from '@defigents/providers';
import { Queue, Worker, type Job } from 'bullmq';
import type { Redis } from 'ioredis';
import { watchJobRuns } from './job-status.ts';
import {
  analyzeCandidates,
  readFollowedCurves,
  readFollowedFills,
  readFollowedPositions,
  refreshCandidates,
  type DiscoveryDependencies,
} from './jobs/smart-money-jobs.ts';
import { errorText, log } from './log.ts';
import { PostgresSmartMoneyStore } from './smart-money-store.ts';

/** Rhythm of the smart money jobs (ADR 0032). */
const POSITIONS_EVERY_MS = 60_000;
const FILLS_EVERY_MS = 2 * 60_000;
const CURVES_EVERY_MS = 3_600_000;
const CANDIDATES_EVERY_MS = 24 * 3_600_000;
/** A few candidates every 10 minutes: the 300 of the day spread over it, with room for retries. */
const ANALYSIS_EVERY_MS = 10 * 60_000;
const ANALYSIS_BATCH = 5;

const SCHEDULES: Readonly<Record<string, { readonly queue: string; readonly every: number }>> = {
  [SMART_MONEY_JOB.readPositions]: { queue: SMART_MONEY_QUEUE, every: POSITIONS_EVERY_MS },
  [SMART_MONEY_JOB.readFills]: { queue: SMART_MONEY_QUEUE, every: FILLS_EVERY_MS },
  [SMART_MONEY_JOB.readCurves]: { queue: SMART_MONEY_QUEUE, every: CURVES_EVERY_MS },
  [SMART_MONEY_JOB.refreshCandidates]: { queue: DISCOVERY_QUEUE, every: CANDIDATES_EVERY_MS },
  [SMART_MONEY_JOB.analyzeCandidates]: { queue: DISCOVERY_QUEUE, every: ANALYSIS_EVERY_MS },
};

/** BullMQ processor of both smart money queues; each job answers how many items it handled. */
export function createSmartMoneyProcessor(deps: DiscoveryDependencies): (job: Pick<Job, 'name'>) => Promise<number> {
  return (job) => {
    switch (job.name) {
      case SMART_MONEY_JOB.readPositions:
        return readFollowedPositions(deps);
      case SMART_MONEY_JOB.readFills:
        return readFollowedFills(deps);
      case SMART_MONEY_JOB.readCurves:
        return readFollowedCurves(deps);
      case SMART_MONEY_JOB.refreshCandidates:
        return refreshCandidates(deps);
      case SMART_MONEY_JOB.analyzeCandidates:
        return analyzeCandidates(deps, ANALYSIS_BATCH);
      default:
        return Promise.reject(new Error(`unknown smart money job: ${job.name}`));
    }
  };
}

export interface SmartMoneyOptions {
  readonly redis: Redis;
  readonly db: Database;
  readonly reader: PerpAccountReader;
  readonly leaderboard: TraderLeaderboardProvider;
  readonly clock: Clock;
}

/**
 * The two smart money queues with their schedules and workers, one job at a time each: the
 * venue's weight budget is shared in this process. Returns what closes them.
 */
export async function startSmartMoney(options: SmartMoneyOptions): Promise<() => Promise<void>> {
  const { redis, db } = options;
  const processor = createSmartMoneyProcessor({
    store: new PostgresSmartMoneyStore(db),
    reader: options.reader,
    leaderboard: options.leaderboard,
    clock: options.clock,
  });
  const queues = new Map(
    [SMART_MONEY_QUEUE, DISCOVERY_QUEUE].map((name) => [name, new Queue(name, { connection: redis })]),
  );
  for (const [job, schedule] of Object.entries(SCHEDULES)) {
    await queues
      .get(schedule.queue)
      ?.upsertJobScheduler(
        job,
        { every: schedule.every },
        { name: job, opts: { removeOnComplete: true, removeOnFail: 50 } },
      );
  }
  const workers = [...queues.keys()].map((name) => {
    const worker = new Worker(name, processor, { connection: redis, concurrency: 1 });
    watchJobRuns(worker, name, db);
    worker.on('failed', (job, error) => {
      log.warn('smart money job failed', { job: job?.name, error: errorText(error) });
    });
    worker.on('error', (error) => {
      log.error('smart money worker error', { error: errorText(error) });
    });
    return worker;
  });
  return async () => {
    for (const worker of workers) await worker.close();
    for (const queue of queues.values()) await queue.close();
  };
}
