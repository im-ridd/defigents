import type { CuratedFeedProvider, FeedPost } from '@defigents/core';
import { ProviderError, type Clock } from '@defigents/providers';

/** Pages read per run at most (about 20 posts each): a cap on the first reading and on a long pause. */
export const MAX_PAGES = 40;

/** Where the posts of a channel are kept. */
export interface ChannelStore {
  /** The number of the newest post stored from a source; null when none is. */
  newestPost(source: string): Promise<number | null>;
  /** Stores the posts not stored yet; returns how many. */
  recordPosts(source: string, posts: readonly FeedPost[]): Promise<number>;
}

export interface ChannelDependencies {
  readonly feed: CuratedFeedProvider;
  readonly store: ChannelStore;
  readonly clock: Clock;
  /** How far back the first reading of the channel goes. */
  readonly firstReadMs: number;
  /** Later readings do not go further back either: after a channel was off, what it wrote is old news. */
  readonly onlyRecent?: boolean;
}

/**
 * The channel's new posts, back to the newest one stored (the first time, back to `firstReadMs`).
 * They are stored only once every page is read: a failure stores nothing and the next run starts
 * again, so no post is ever skipped. Returns the posts stored.
 */
export async function readChannel(deps: ChannelDependencies): Promise<number> {
  const { feed, store, clock, firstReadMs, onlyRecent = false } = deps;
  const newest = await store.newestPost(feed.source);
  const since = clock.now() - firstReadMs;
  const isNew = (post: FeedPost): boolean => {
    const recent = post.postedAt.getTime() >= since;
    return newest === null ? recent : post.id > newest && (recent || !onlyRecent);
  };
  const fresh: FeedPost[] = [];
  let before: number | undefined;
  for (let page = 0; page < MAX_PAGES; page++) {
    const posts = await feed.page(before);
    const kept = posts.filter(isNew);
    fresh.push(...kept);
    if (posts.length === 0 || kept.length < posts.length) break;
    before = Math.min(...posts.map((post) => post.id));
  }
  return store.recordPosts(feed.source, fresh);
}

/** Failures about the post itself, not about the model's service: the next post may well work. */
export function isPostFailure(error: unknown): boolean {
  return error instanceof ProviderError && (error.kind === 'invalid-response' || error.kind === 'rejected');
}
