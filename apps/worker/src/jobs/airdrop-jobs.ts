import {
  nameKey,
  proposalsOf,
  type AirdropExtractor,
  type CardRef,
  type CuratedFeedProvider,
  type FeedPost,
  type PostExtraction,
} from '@defigents/core';
import { failureReason, ProviderError, type Clock } from '@defigents/providers';

/** The first reading of the channel goes back this far: older airdrops are mostly over. */
export const FIRST_READ_MS = 180 * 24 * 3_600_000;
/** Pages read per run at most (about 20 posts each): a cap on the first reading and on a long pause. */
export const MAX_PAGES = 40;
/** Posts read by the model per run (the model's gate spaces the calls out to its free tier). */
export const POSTS_PER_RUN = 20;
/** A post the model failed to read this many times is left alone. */
export const MAX_ATTEMPTS = 3;
/** A card name longer than this is cut (the catalog's limit). */
const NAME_LIMIT = 80;
/** Names of new projects still in the inbox given to the model at most. */
export const OPEN_NAMES = 300;

export interface PendingPost {
  readonly source: string;
  readonly id: number;
  readonly postedAt: Date;
  readonly text: string;
  readonly replyTo: number | null;
}

export interface ProposalRecord {
  readonly projectId: string | null;
  readonly name: string;
  readonly project: unknown;
}

export interface AirdropStore {
  /** The number of the newest post stored from a source; null when none is. */
  newestPost(source: string): Promise<number | null>;
  /** Stores the posts not stored yet; returns how many. */
  recordPosts(source: string, posts: readonly FeedPost[]): Promise<number>;
  /** Posts waiting for the model, oldest first. */
  pendingPosts(limit: number): Promise<PendingPost[]>;
  cards(): Promise<CardRef[]>;
  /** The names of the new projects proposed and not decided yet, newest first. */
  openProposalNames(limit: number): Promise<string[]>;
  /** The cards a post is about (for the replies, which update the post they answer). */
  cardsOfPost(source: string, postId: number): Promise<string[]>;
  saveReading(
    source: string,
    postId: number,
    kind: string,
    summary: string,
    proposals: ProposalRecord[],
  ): Promise<void>;
  recordFailure(source: string, postId: number, error: string, maxAttempts: number): Promise<void>;
}

export interface ChannelDependencies {
  readonly feed: CuratedFeedProvider;
  readonly store: AirdropStore;
  readonly clock: Clock;
}

/**
 * The channel's new posts, back to the newest one stored (the first time, back to FIRST_READ_MS).
 * They are stored only once every page is read: a failure stores nothing and the next run starts
 * again, so no post is ever skipped. Returns the posts stored.
 */
export async function readChannel(deps: ChannelDependencies): Promise<number> {
  const { feed, store, clock } = deps;
  const newest = await store.newestPost(feed.source);
  const since = clock.now() - FIRST_READ_MS;
  const isNew = (post: FeedPost): boolean => (newest === null ? post.postedAt.getTime() >= since : post.id > newest);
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

export interface ReadingDependencies {
  readonly extractor: AirdropExtractor;
  readonly store: AirdropStore;
  readonly clock: Clock;
}

/** Links to a post of a Telegram channel: `t.me/<channel>/<id>` or `t.me/s/<channel>/<id>`. */
const TELEGRAM_POST = /t\.me\/(?:s\/)?(\w+)\/(\d+)/g;

/**
 * The posts of its own channel a post answers or links to: the author updates a project by replying
 * to its post or by linking it ("seen HERE").
 */
export function referencedPosts(post: Pick<PendingPost, 'source' | 'id' | 'text' | 'replyTo'>): number[] {
  const channel = post.source.startsWith('telegram:') ? post.source.slice('telegram:'.length).toLowerCase() : null;
  const ids = new Set<number>(post.replyTo === null ? [] : [post.replyTo]);
  for (const match of post.text.matchAll(TELEGRAM_POST)) {
    if (channel !== null && match[1]?.toLowerCase() === channel) ids.add(Number(match[2]));
  }
  ids.delete(post.id);
  return [...ids];
}

/** The cards of the posts a post answers or links to, each once. */
async function answeredCards(post: PendingPost, store: AirdropStore): Promise<string[]> {
  const cards = new Set<string>();
  for (const id of referencedPosts(post)) for (const card of await store.cardsOfPost(post.source, id)) cards.add(card);
  return [...cards];
}

/** Failures about the post itself, not about the model's service: the next post may well work. */
function isPostFailure(error: unknown): boolean {
  return error instanceof ProviderError && (error.kind === 'invalid-response' || error.kind === 'rejected');
}

/**
 * The names the model is told about, so that a project keeps its name from post to post: the cards
 * and the new projects in the inbox, each once.
 */
class KnownNames {
  readonly #names = new Map<string, string>();

  constructor(names: readonly string[]) {
    this.add(names);
  }

  add(names: readonly string[]): void {
    for (const name of names) if (!this.#names.has(nameKey(name))) this.#names.set(nameKey(name), name);
  }

  get list(): string[] {
    return [...this.#names.values()];
  }
}

/** Reads a post and stores its proposals; returns the names of the new projects it proposes. */
async function readPost(
  post: PendingPost,
  cards: readonly CardRef[],
  known: readonly string[],
  deps: ReadingDependencies,
): Promise<string[]> {
  const extraction: PostExtraction = await deps.extractor.extract({
    text: post.text,
    postedAt: post.postedAt,
    knownProjects: known,
  });
  const context = {
    text: post.text,
    postedAt: post.postedAt,
    now: new Date(deps.clock.now()),
    cards,
    answeredCards: await answeredCards(post, deps.store),
  };
  const proposals = proposalsOf(extraction, context).map((draft) => ({
    projectId: draft.projectId,
    name: draft.project.name.slice(0, NAME_LIMIT),
    project: draft.project,
  }));
  await deps.store.saveReading(post.source, post.id, extraction.kind, extraction.summary, proposals);
  return proposals.filter((proposal) => proposal.projectId === null).map((proposal) => proposal.name);
}

/**
 * A few pending posts read by the model, oldest first (a reply after the post it answers), each
 * turned into proposals for the operator. A failure about one post is counted on it; a failure of
 * the service (rate limit, network) stops the run, and the job fails. Returns the posts read.
 */
export async function readPendingPosts(deps: ReadingDependencies): Promise<number> {
  const posts = await deps.store.pendingPosts(POSTS_PER_RUN);
  if (posts.length === 0) return 0;
  const cards = await deps.store.cards();
  const known = new KnownNames(cards.map((card) => card.name));
  known.add(await deps.store.openProposalNames(OPEN_NAMES));
  let read = 0;
  for (const post of posts) {
    try {
      known.add(await readPost(post, cards, known.list, deps));
      read++;
    } catch (error) {
      if (!isPostFailure(error)) throw error;
      await deps.store.recordFailure(post.source, post.id, failureReason(error), MAX_ATTEMPTS);
    }
  }
  return read;
}
