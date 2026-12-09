import type { AirdropExtractor, CuratedFeedProvider } from '@defigents/core';
import {
  airdropCardRefs,
  airdropCardsOfPost,
  newestAirdropPost,
  pendingAirdropPosts,
  recordAirdropPosts,
  recordAirdropReadingFailure,
  saveAirdropReading,
  type Database,
} from '@defigents/db';
import { AIRDROP_JOB, AIRDROP_QUEUE } from '@defigents/jobs';
import type { Clock } from '@defigents/providers';
import { Queue, Worker, type Job } from 'bullmq';
import type { Redis } from 'ioredis';
import { watchJobRuns } from './job-status.ts';
import { readChannel, readPendingPosts, type AirdropStore } from './jobs/airdrop-jobs.ts';
import { errorText, log } from './log.ts';

/** The channel is read every 30 minutes (Fase 2 A2): airdrop news is rarely more urgent. */
const CHANNEL_EVERY_MS = 30 * 60_000;

export function postgresAirdropStore(db: Database): AirdropStore {
  return {
    newestPost: (source) => newestAirdropPost(db, source),
    recordPosts: (source, posts) => recordAirdropPosts(db, source, posts),
    pendingPosts: (limit) => pendingAirdropPosts(db, limit),
    cards: () => airdropCardRefs(db),
    cardsOfPost: (source, postId) => airdropCardsOfPost(db, source, postId),
    saveReading: async (source, postId, kind, summary, proposals) => {
      await saveAirdropReading(db, source, postId, { kind, summary, proposals });
    },
    recordFailure: (source, postId, error, maxAttempts) =>
      recordAirdropReadingFailure(db, source, postId, error, maxAttempts),
  };
}

export interface AirdropJobDependencies {
  readonly feed: CuratedFeedProvider;
  /** Absent without a key: the posts are stored, and read once a key is set. */
  readonly extractor: AirdropExtractor | undefined;
  readonly store: AirdropStore;
  readonly clock: Clock;
}

/** The pending posts read by the model; nothing without a model. */
function readPosts(deps: AirdropJobDependencies): Promise<number> {
  const { extractor, store } = deps;
  return extractor ? readPendingPosts({ extractor, store }) : Promise.resolve(0);
}

/**
 * The channel's new posts, then the pending posts read. The posts waiting are read even when the
 * channel did not answer; its failure then fails the job. Returns the posts stored and read.
 */
export async function runChannel(deps: AirdropJobDependencies): Promise<number> {
  let stored = 0;
  let failure: Error | undefined;
  try {
    stored = await readChannel(deps);
  } catch (error) {
    failure = error instanceof Error ? error : new Error(String(error));
  }
  const read = await readPosts(deps);
  if (failure !== undefined) throw failure;
  return stored + read;
}

/** BullMQ processor of the airdrop queue. */
export function createAirdropProcessor(deps: AirdropJobDependencies): (job: Pick<Job, 'name'>) => Promise<number> {
  return (job) => {
    if (job.name === AIRDROP_JOB.readChannel) return runChannel(deps);
    if (job.name === AIRDROP_JOB.readPosts) return readPosts(deps);
    return Promise.reject(new Error(`unknown airdrop job: ${job.name}`));
  };
}

/** The airdrop queue with its schedule and worker, one job at a time. Returns what closes them. */
export async function startAirdrops(
  redis: Redis,
  db: Database,
  deps: AirdropJobDependencies,
): Promise<() => Promise<void>> {
  const queue = new Queue(AIRDROP_QUEUE, { connection: redis });
  await queue.upsertJobScheduler(
    AIRDROP_JOB.readChannel,
    { every: CHANNEL_EVERY_MS },
    { name: AIRDROP_JOB.readChannel, opts: { removeOnComplete: true, removeOnFail: 50 } },
  );
  const worker = new Worker(AIRDROP_QUEUE, createAirdropProcessor(deps), { connection: redis, concurrency: 1 });
  watchJobRuns(worker, AIRDROP_QUEUE, db);
  worker.on('failed', (job, error) => {
    log.warn('airdrop job failed', { job: job?.name, error: errorText(error) });
  });
  worker.on('error', (error) => {
    log.error('airdrop worker error', { error: errorText(error) });
  });
  return async () => {
    await worker.close();
    await queue.close();
  };
}
