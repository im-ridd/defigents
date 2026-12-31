import {
  isAutomaticPost,
  newsDecision,
  type CuratedFeedProvider,
  type LeftOutReason,
  type NewsImageProvider,
  type NewsReader,
  type NewsStoryDraft,
  type RecentStory,
  type StoredImage,
} from '@defigents/core';
import type { MissingNewsImage, NewsPostRef, PendingNewsPost } from '@defigents/db';
import { failureReason, ProviderError, type Clock } from '@defigents/providers';
import { isPostFailure, readChannel, type ChannelStore } from './channel-reading.ts';

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
/** The reading of a channel goes back two days at most: older news is no news. */
export const FIRST_READ_MS = 2 * DAY_MS;
/** Posts looked at per run (the model's gate spaces the calls out). */
export const POSTS_PER_RUN = 20;
/** Posts the model reads for the news in a UTC day at most: the free budget is shared with the airdrops. */
export const MODEL_READS_PER_DAY = 300;
/** A post the model failed to read this many times is left alone. */
export const MAX_ATTEMPTS = 3;
/** The stories a post can be told again of: from the last three days, this many at most. */
export const RECENT_MS = 3 * DAY_MS;
export const RECENT_STORIES = 60;
/** Pictures copied per run at most, only of recent posts: their addresses expire. */
export const IMAGES_PER_RUN = 20;
export const IMAGES_KEPT_DAYS = 30;

export interface NewsStore extends ChannelStore {
  /** The channels to read, e.g. `telegram:cointelegraph`. */
  sources(): Promise<string[]>;
  /** Posts waiting to be read, oldest first. */
  pendingPosts(limit: number): Promise<PendingNewsPost[]>;
  /** The stories told since a moment, newest first. */
  recentStories(since: Date, limit: number): Promise<RecentStory[]>;
  /** How many posts the model read since a moment. */
  modelReads(since: Date): Promise<number>;
  leaveOut(post: NewsPostRef, reason: LeftOutReason, byModel: boolean): Promise<void>;
  /** Keeps a post in the story given, or in a new one, whose id it returns. */
  keep(post: NewsPostRef, storyId: string | null, story: NewsStoryDraft): Promise<string | null>;
  recordFailure(post: NewsPostRef, error: string, maxAttempts: number): Promise<void>;
  /** The pictures of the kept posts since a moment that were not looked at yet, newest first. */
  missingImages(since: Date, limit: number): Promise<MissingNewsImage[]>;
  /** Stores the picture of a post; `null` for one that cannot be used. */
  recordImage(post: NewsPostRef, image: StoredImage | null): Promise<void>;
  forgetImages(days: number): Promise<number>;
}

export interface NewsDependencies {
  readonly feedOf: (source: string) => CuratedFeedProvider;
  /** Absent without a key: the posts are stored, and read once a key is set. */
  readonly reader: NewsReader | undefined;
  readonly images: NewsImageProvider;
  readonly store: NewsStore;
  readonly clock: Clock;
}

/** The new posts of every channel; one that does not answer does not stop the others. */
async function readSources(deps: NewsDependencies): Promise<{ stored: number; failures: unknown[] }> {
  const { feedOf, store, clock } = deps;
  const failures: unknown[] = [];
  let stored = 0;
  for (const source of await store.sources()) {
    try {
      stored += await readChannel({ feed: feedOf(source), store, clock, firstReadMs: FIRST_READ_MS, onlyRecent: true });
    } catch (error) {
      failures.push(error);
    }
  }
  return { stored, failures };
}

/** The reason to leave a post out without asking the model, if there is one. */
function plainReason(text: string): LeftOutReason | null {
  if (text.trim() === '') return 'no_text';
  return isAutomaticPost(text) ? 'automatic' : null;
}

/** Asks the model about a post and does what follows. */
async function readPost(post: PendingNewsPost, reader: NewsReader, deps: NewsDependencies): Promise<void> {
  const recent = await deps.store.recentStories(new Date(post.postedAt.getTime() - RECENT_MS), RECENT_STORIES);
  const reading = await reader.read({ text: post.text, postedAt: post.postedAt, recent });
  const decision = newsDecision(reading, post, recent);
  if (decision.kind === 'left-out') await deps.store.leaveOut(post, decision.reason, true);
  else await deps.store.keep(post, decision.kind === 'same-story' ? decision.storyId : null, decision.story);
}

/**
 * The waiting posts, oldest first: those a program writes are left out at once, the others are read
 * by the model within its daily share. A failure about one post is counted on it; a failure of the
 * service stops the run, and the job fails. Returns the posts dealt with.
 */
export async function readPendingNews(deps: NewsDependencies): Promise<number> {
  const { reader, store, clock } = deps;
  const today = new Date(Math.floor(clock.now() / DAY_MS) * DAY_MS);
  let left = MODEL_READS_PER_DAY - (await store.modelReads(today));
  let done = 0;
  for (const post of await store.pendingPosts(POSTS_PER_RUN)) {
    const reason = plainReason(post.text);
    if (reason !== null) {
      await store.leaveOut(post, reason, false);
      done++;
      continue;
    }
    if (!reader || left <= 0) continue;
    left--;
    try {
      await readPost(post, reader, deps);
      done++;
    } catch (error) {
      if (!isPostFailure(error)) throw error;
      await store.recordFailure(post, failureReason(error), MAX_ATTEMPTS);
    }
  }
  return done;
}

/** The picture is gone, forbidden, too big or not an image: asking again would not help. */
function isUnusable(error: unknown): boolean {
  return error instanceof ProviderError && ['rejected', 'auth', 'invalid-response'].includes(error.kind);
}

/**
 * Copies the pictures of the kept posts, and forgets those of a month ago. One that cannot be used
 * is noted and not asked for again; when the server fails, the rest waits for the next run.
 */
export async function copyImages({ images, store, clock }: NewsDependencies): Promise<number> {
  await store.forgetImages(IMAGES_KEPT_DAYS);
  let copied = 0;
  for (const { url, ...post } of await store.missingImages(new Date(clock.now() - RECENT_MS), IMAGES_PER_RUN)) {
    try {
      await store.recordImage(post, await images.image(url));
      copied++;
    } catch (error) {
      if (!isUnusable(error)) throw error;
      await store.recordImage(post, null);
    }
  }
  return copied;
}

/**
 * The channels' new posts, then the waiting ones read and the pictures copied. A step that fails
 * does not stop the next ones: its failure then fails the job. Returns the posts stored and dealt with.
 */
export async function runNews(deps: NewsDependencies): Promise<number> {
  const { stored, failures } = await readSources(deps);
  let done = 0;
  try {
    done = await readPendingNews(deps);
  } catch (error) {
    failures.push(error);
  }
  try {
    await copyImages(deps);
  } catch (error) {
    failures.push(error);
  }
  if (failures.length > 0) throw failures[0] instanceof Error ? failures[0] : new Error(String(failures[0]));
  return stored + done;
}
