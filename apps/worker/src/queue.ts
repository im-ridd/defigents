import type { Job, Queue } from 'bullmq';
import { JOB, snapshotJobId, walletRefSchema } from '@defigents/jobs';
import { refreshPrices, snapshotWallet, spreadDelays, type JobDependencies } from './jobs/portfolio-jobs.ts';
import { log } from './log.ts';

export { PORTFOLIO_QUEUE as QUEUE_NAME } from '@defigents/jobs';

/** One pending "prices now" job at a time, whatever the number of wallets discovered together. */
const PRICES_AFTER_DISCOVERY = 'refresh-prices-after-discovery';

/**
 * Snapshots are retried a few times: a provider outage usually lasts minutes. A failed job is
 * removed: kept, it would hold the wallet's job id and block its next snapshots.
 */
const SNAPSHOT_JOB_OPTIONS = {
  attempts: 3,
  backoff: { type: 'exponential', delay: 60_000 },
  removeOnComplete: true,
  removeOnFail: true,
} as const;

export interface SchedulerSettings {
  readonly snapshotIntervalMs: number;
  readonly pricesIntervalMs: number;
}

/** Recurring jobs. Idempotent: re-running at every start just updates the schedules. */
export async function scheduleRecurringJobs(queue: Queue, settings: SchedulerSettings): Promise<void> {
  await queue.upsertJobScheduler(
    JOB.planSnapshots,
    { every: settings.snapshotIntervalMs },
    { name: JOB.planSnapshots, opts: { removeOnComplete: true, removeOnFail: 50 } },
  );
  await queue.upsertJobScheduler(
    JOB.refreshPrices,
    { every: settings.pricesIntervalMs },
    { name: JOB.refreshPrices, opts: { removeOnComplete: true, removeOnFail: 50 } },
  );
}

/**
 * One snapshot job per wallet, spread over the interval (never a burst). The job id is the wallet
 * id, so a wallet whose previous snapshot is still waiting is not queued twice.
 */
async function planSnapshots(queue: Queue, deps: JobDependencies, intervalMs: number): Promise<number> {
  const refs = await deps.store.listWalletRefs();
  const delays = spreadDelays(refs.length, intervalMs);
  await queue.addBulk(
    refs.map((ref, i) => ({
      name: JOB.snapshotWallet,
      data: ref,
      opts: { ...SNAPSHOT_JOB_OPTIONS, delay: delays[i] ?? 0, jobId: snapshotJobId(ref.walletId) },
    })),
  );
  return refs.length;
}

/** BullMQ processor: validates job data at the boundary and dispatches to the jobs. */
export function createProcessor(
  queue: Queue,
  deps: JobDependencies,
  settings: SchedulerSettings,
): (job: Job) => Promise<unknown> {
  return async (job) => {
    switch (job.name) {
      case JOB.planSnapshots: {
        const planned = await planSnapshots(queue, deps, settings.snapshotIntervalMs);
        log.info('snapshot pianificati', { wallets: planned });
        return planned;
      }
      case JOB.snapshotWallet: {
        const ref = walletRefSchema.parse(job.data);
        const summary = await snapshotWallet(ref, deps);
        log.info('snapshot salvato', { walletId: ref.walletId, ...summary });
        // A freshly discovered wallet brings new assets: price them now, not at the next round.
        if (summary.discovered) {
          await queue.add(
            JOB.refreshPrices,
            {},
            { jobId: PRICES_AFTER_DISCOVERY, removeOnComplete: true, removeOnFail: 50 },
          );
        }
        return summary;
      }
      case JOB.refreshPrices: {
        const priced = await refreshPrices(deps);
        log.info('prezzi aggiornati', { priced });
        return priced;
      }
      default:
        throw new Error(`job sconosciuto: ${job.name}`);
    }
  };
}
