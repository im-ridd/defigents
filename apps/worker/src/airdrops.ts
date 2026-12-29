import type {
  AirdropExtractor,
  AirdropPointsProvider,
  ChainId,
  CuratedFeedProvider,
  ProjectFactsProvider,
  RewardClaimsProvider,
  TokenQuoteProvider,
  VenueActivityProvider,
} from '@defigents/core';
import {
  adoptAirdropProposals,
  airdropCandidateRefs,
  airdropCardRefs,
  airdropCardsOfPost,
  airdropFactTargets,
  airdropOrphanProposals,
  newestAirdropPost,
  pendingAirdropPosts,
  recordAirdropPosts,
  recordAirdropReadingFailure,
  saveAirdropFacts,
  saveAirdropReading,
  type Database,
} from '@defigents/db';
import { AIRDROP_JOB, AIRDROP_QUEUE } from '@defigents/jobs';
import type { Clock } from '@defigents/providers';
import { Queue, Worker, type Job } from 'bullmq';
import type { Redis } from 'ioredis';
import { watchJobRuns } from './job-status.ts';
import { refreshFacts, type FactsStore } from './jobs/airdrop-facts.ts';
import { FIRST_READ_MS, readPendingPosts, type AirdropStore } from './jobs/airdrop-jobs.ts';
import { readChannel } from './jobs/channel-reading.ts';
import { refreshPoints, type PointsStore } from './jobs/points-jobs.ts';
import { refreshRewards, type RewardStore } from './jobs/reward-jobs.ts';
import { refreshVenues, type VenueStore } from './jobs/venue-jobs.ts';
import { errorText, log } from './log.ts';

/** The channel is read every 30 minutes (Fase 2 A2): airdrop news is rarely more urgent. */
const CHANNEL_EVERY_MS = 30 * 60_000;
/** The projects' facts every 6 hours (A3): TVL and prices move, raises and hacks rarely. */
const FACTS_EVERY_MS = 6 * 3_600_000;
/** The wallets' trading on the venues every hour (A5): a farming day shows the same day. */
const VENUES_EVERY_MS = 3_600_000;
/** The rewards waiting on Merkl every 6 hours (A6): its distributions are published a few times a day. */
const REWARDS_EVERY_MS = 6 * 3_600_000;
/** The points of the programs read by address every 6 hours (A10): most credit them once a week. */
const POINTS_EVERY_MS = 6 * 3_600_000;

export function postgresAirdropStore(db: Database): AirdropStore {
  return {
    newestPost: (source) => newestAirdropPost(db, source),
    recordPosts: (source, posts) => recordAirdropPosts(db, source, posts),
    pendingPosts: (limit) => pendingAirdropPosts(db, limit),
    cards: () => airdropCardRefs(db),
    candidates: () => airdropCandidateRefs(db),
    orphanProposals: () => airdropOrphanProposals(db),
    adopt: async (ids, candidateId, name) => {
      await adoptAirdropProposals(db, ids, candidateId, name);
    },
    cardsOfPost: (source, postId) => airdropCardsOfPost(db, source, postId),
    saveReading: async (source, postId, kind, summary, proposals) => {
      await saveAirdropReading(db, source, postId, { kind, summary, proposals });
    },
    recordFailure: (source, postId, error, maxAttempts) =>
      recordAirdropReadingFailure(db, source, postId, error, maxAttempts),
  };
}

export function postgresFactsStore(db: Database): FactsStore {
  return {
    targets: () => airdropFactTargets(db),
    save: async (projectId, facts) => {
      await saveAirdropFacts(db, projectId, facts);
    },
  };
}

export interface AirdropJobDependencies {
  readonly feed: CuratedFeedProvider;
  /** Absent without a key: the posts are stored, and read once a key is set. */
  readonly extractor: AirdropExtractor | undefined;
  readonly store: AirdropStore;
  readonly clock: Clock;
  readonly facts: ProjectFactsProvider;
  readonly quotes: TokenQuoteProvider;
  readonly factsStore: FactsStore;
  readonly venues: readonly VenueActivityProvider[];
  readonly venueStore: VenueStore;
  readonly rewards: readonly RewardClaimsProvider[];
  readonly rewardChains: readonly ChainId[];
  readonly rewardStore: RewardStore;
  readonly points: readonly AirdropPointsProvider[];
  readonly pointsStore: PointsStore;
}

/** What reading the channel needs. */
type ChannelJobDependencies = Pick<AirdropJobDependencies, 'feed' | 'extractor' | 'store' | 'clock'>;

/** The pending posts read by the model; nothing without a model. */
function readPosts(deps: ChannelJobDependencies): Promise<number> {
  const { extractor, store, clock } = deps;
  return extractor ? readPendingPosts({ extractor, store, clock }) : Promise.resolve(0);
}

/**
 * The channel's new posts, then the pending posts read. The posts waiting are read even when the
 * channel did not answer; its failure then fails the job. Returns the posts stored and read.
 */
export async function runChannel(deps: ChannelJobDependencies): Promise<number> {
  let stored = 0;
  let failure: Error | undefined;
  try {
    const { feed, store, clock } = deps;
    stored = await readChannel({ feed, store, clock, firstReadMs: FIRST_READ_MS });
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
    if (job.name === AIRDROP_JOB.refreshFacts) {
      return refreshFacts({ facts: deps.facts, quotes: deps.quotes, store: deps.factsStore });
    }
    if (job.name === AIRDROP_JOB.refreshVenues) return refreshVenues({ venues: deps.venues, store: deps.venueStore });
    if (job.name === AIRDROP_JOB.refreshRewards) {
      return refreshRewards({ providers: deps.rewards, store: deps.rewardStore, chains: deps.rewardChains });
    }
    if (job.name === AIRDROP_JOB.refreshPoints) {
      return refreshPoints({ programs: deps.points, store: deps.pointsStore, clock: deps.clock });
    }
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
  await queue.upsertJobScheduler(
    AIRDROP_JOB.refreshFacts,
    { every: FACTS_EVERY_MS },
    { name: AIRDROP_JOB.refreshFacts, opts: { removeOnComplete: true, removeOnFail: 50 } },
  );
  await queue.upsertJobScheduler(
    AIRDROP_JOB.refreshVenues,
    { every: VENUES_EVERY_MS },
    { name: AIRDROP_JOB.refreshVenues, opts: { removeOnComplete: true, removeOnFail: 50 } },
  );
  await queue.upsertJobScheduler(
    AIRDROP_JOB.refreshRewards,
    { every: REWARDS_EVERY_MS },
    { name: AIRDROP_JOB.refreshRewards, opts: { removeOnComplete: true, removeOnFail: 50 } },
  );
  await queue.upsertJobScheduler(
    AIRDROP_JOB.refreshPoints,
    { every: POINTS_EVERY_MS },
    { name: AIRDROP_JOB.refreshPoints, opts: { removeOnComplete: true, removeOnFail: 50 } },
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
