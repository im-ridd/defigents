import {
  enabledNewsSources,
  forgetNewsImages,
  keepNewsPost,
  leaveOutNewsPost,
  missingNewsImages,
  newestNewsPost,
  newsModelReads,
  pendingNewsPosts,
  recentNewsStories,
  recordNewsFailure,
  recordNewsImage,
  recordNewsPosts,
  type Database,
} from '@defigents/db';
import { NEWS_JOB, NEWS_QUEUE } from '@defigents/jobs';
import { Queue, Worker } from 'bullmq';
import type { Redis } from 'ioredis';
import { watchJobRuns } from './job-status.ts';
import { runNews, type NewsDependencies, type NewsStore } from './jobs/news-jobs.ts';
import { errorText, log } from './log.ts';

/** The channels are read every 15 minutes (ADR 0066): about 27 posts a day between the first four. */
const NEWS_EVERY_MS = 15 * 60_000;

export function postgresNewsStore(db: Database): NewsStore {
  return {
    sources: () => enabledNewsSources(db),
    newestPost: (source) => newestNewsPost(db, source),
    recordPosts: (source, posts) => recordNewsPosts(db, source, posts),
    pendingPosts: (limit) => pendingNewsPosts(db, limit),
    recentStories: (since, limit) => recentNewsStories(db, since, limit),
    modelReads: (since) => newsModelReads(db, since),
    leaveOut: (post, reason, byModel) => leaveOutNewsPost(db, post, reason, byModel),
    keep: (post, storyId, story) => keepNewsPost(db, post, storyId, story),
    recordFailure: (post, error, maxAttempts) => recordNewsFailure(db, post, error, maxAttempts),
    missingImages: (since, limit) => missingNewsImages(db, since, limit),
    recordImage: (post, image) => recordNewsImage(db, post, image),
    forgetImages: (days) => forgetNewsImages(db, days),
  };
}

/** The news queue with its schedule and worker, one job at a time. Returns what closes them. */
export async function startNews(redis: Redis, db: Database, deps: NewsDependencies): Promise<() => Promise<void>> {
  const queue = new Queue(NEWS_QUEUE, { connection: redis });
  await queue.upsertJobScheduler(
    NEWS_JOB.readNews,
    { every: NEWS_EVERY_MS },
    { name: NEWS_JOB.readNews, opts: { removeOnComplete: true, removeOnFail: 50 } },
  );
  const worker = new Worker(NEWS_QUEUE, () => runNews(deps), { connection: redis, concurrency: 1 });
  watchJobRuns(worker, NEWS_QUEUE, db);
  worker.on('failed', (job, error) => {
    log.warn('news job failed', { job: job?.name, error: errorText(error) });
  });
  worker.on('error', (error) => {
    log.error('news worker error', { error: errorText(error) });
  });
  return async () => {
    await worker.close();
    await queue.close();
  };
}
