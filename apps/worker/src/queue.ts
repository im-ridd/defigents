import type { Job, Queue } from 'bullmq';
import {
  exchangeAccountRefSchema,
  JOB,
  refreshRequestSchema,
  snapshotJobId,
  snapshotJobSchema,
  type ExchangeAccountRef,
  type WalletJobData,
} from '@defigents/jobs';
import type { ChainId } from '@defigents/core';
import { refreshPrices, snapshotWallet, spreadDelays, type JobDependencies } from './jobs/portfolio-jobs.ts';
import { log } from './log.ts';

export { PORTFOLIO_QUEUE as QUEUE_NAME } from '@defigents/jobs';

/** One pending "prices now" job at a time, whatever the number of wallets with new coins together. */
const PRICES_AFTER_DISCOVERY = 'refresh-prices-after-discovery';
/** One pending "prices now" job for manual refreshes, whatever the number of clicks. */
const PRICES_ON_REQUEST = 'refresh-prices-on-request';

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

/** What snapshots and manual refreshes ask of the other queues. */
export interface RefreshHooks {
  /** A history step on the chains whose balances changed (or that were just found). */
  readonly catchUpHistory: (ref: WalletJobData, chains: readonly ChainId[]) => Promise<number>;
  /** Past prices of what was just added (a coin entered by hand with an old date, ADR 0022). */
  readonly fillPastPrices?: (() => Promise<void>) | undefined;
  /** An exchange account just added (Fase 8a): its key's check; the wallet to snapshot, if accepted. */
  readonly checkExchange?:
    ((ref: ExchangeAccountRef) => Promise<{ status: string; walletId?: string | undefined }>) | undefined;
}

/**
 * A snapshot of the wallet as soon as possible, with a search on all its networks: the round's
 * delayed job is moved forward, a missing one is added, a running one is left as it is. A job not
 * started yet is told to search, so funds arrived on a dormant network show up now.
 */
export async function snapshotNow(queue: Queue, ref: WalletJobData): Promise<void> {
  const id = snapshotJobId(ref.walletId);
  const data = { ...ref, discover: true };
  const existing = await queue.getJob(id);
  if (existing === undefined) {
    await queue.add(JOB.snapshotWallet, data, { ...SNAPSHOT_JOB_OPTIONS, jobId: id });
    return;
  }
  const delayed = await existing.isDelayed();
  if (delayed || (await existing.isWaiting())) await existing.updateData(data);
  if (delayed) await existing.promote();
}

/**
 * The refresh button (light reads only): a snapshot of each wallet (balances and a search for
 * holdings on all its networks; positions only when they are due anyway) and prices now. Each snapshot asks for a history step where balances changed: nothing else is read.
 * Yields, protocols and past prices keep their own rhythm: they are heavy and change slowly.
 */
async function refreshWorkspace(queue: Queue, deps: JobDependencies, hooks: RefreshHooks, data: unknown) {
  const request = refreshRequestSchema.parse(data);
  const refs = (await deps.store.listWalletRefs()).filter(
    (r) => r.tenantId === request.tenantId && (request.walletId === undefined || r.walletId === request.walletId),
  );
  for (const ref of refs) await snapshotNow(queue, ref);
  await queue.add(JOB.refreshPrices, {}, { jobId: PRICES_ON_REQUEST, removeOnComplete: true, removeOnFail: 50 });
  await hooks.fillPastPrices?.();
  return { wallets: refs.length };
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
  hooks: RefreshHooks,
): (job: Job) => Promise<unknown> {
  return async (job) => {
    switch (job.name) {
      case JOB.planSnapshots: {
        const planned = await planSnapshots(queue, deps, settings.snapshotIntervalMs);
        log.info('snapshot pianificati', { wallets: planned });
        return planned;
      }
      case JOB.snapshotWallet: {
        const { discover, ...ref } = snapshotJobSchema.parse(job.data);
        const summary = await snapshotWallet(ref, deps, { discover: discover === true });
        log.info('snapshot salvato', { walletId: ref.walletId, ...summary });
        // New coins are priced now, not at the next round.
        if (summary.newAssets) {
          await queue.add(
            JOB.refreshPrices,
            {},
            { jobId: PRICES_AFTER_DISCOVERY, removeOnComplete: true, removeOnFail: 50 },
          );
        }
        // Best effort: the daily pass of the history reads it anyway.
        if (summary.changed.length > 0) await hooks.catchUpHistory(ref, summary.changed).catch(() => 0);
        return summary;
      }
      case JOB.refreshWorkspace: {
        const summary = await refreshWorkspace(queue, deps, hooks, job.data);
        log.info('manual refresh', summary);
        return summary;
      }
      case JOB.checkExchange: {
        const ref = exchangeAccountRefSchema.parse(job.data);
        const result = (await hooks.checkExchange?.(ref)) ?? { status: 'exchange-off' };
        log.info('exchange account checked', { accountId: ref.accountId, status: result.status });
        if (result.walletId !== undefined) {
          await snapshotNow(queue, { tenantId: ref.tenantId, walletId: result.walletId });
          await queue.add(
            JOB.refreshPrices,
            {},
            { jobId: PRICES_ON_REQUEST, removeOnComplete: true, removeOnFail: 50 },
          );
        }
        return result;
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
