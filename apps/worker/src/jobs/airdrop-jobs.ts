import {
  groupProposals,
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
/** Names of the radar's candidates given to the model at most, newest first. */
export const CANDIDATE_NAMES = 300;

export interface PendingPost {
  readonly source: string;
  readonly id: number;
  readonly postedAt: Date;
  readonly text: string;
  readonly replyTo: number | null;
}

export interface ProposalRecord {
  readonly projectId: string | null;
  readonly candidateId: string | null;
  readonly name: string;
  readonly project: unknown;
}

export interface OrphanProposal {
  readonly id: string;
  readonly name: string;
  readonly project: unknown;
  readonly source: string;
  readonly postId: number;
  readonly replyTo: number | null;
}

export interface AirdropStore {
  /** The number of the newest post stored from a source; null when none is. */
  newestPost(source: string): Promise<number | null>;
  /** Stores the posts not stored yet; returns how many. */
  recordPosts(source: string, posts: readonly FeedPost[]): Promise<number>;
  /** Posts waiting for the model, oldest first. */
  pendingPosts(limit: number): Promise<PendingPost[]>;
  cards(): Promise<CardRef[]>;
  /** The radar's candidates that are not cards yet, newest first, with their signals' links (A8c). */
  candidates(): Promise<CardRef[]>;
  /** Open proposals for a new card from before the radar, oldest post first. */
  orphanProposals(): Promise<OrphanProposal[]>;
  /** Makes proposals the signals of a candidate, or of a new one with the name given. */
  adopt(ids: readonly string[], candidateId: string | null, name: string): Promise<void>;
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

interface Catalog {
  readonly cards: readonly CardRef[];
  candidates: readonly CardRef[];
  readonly known: KnownNames;
}

/** Reads a post and stores its proposals; whether it made a new candidate. */
async function readPost(post: PendingPost, catalog: Catalog, deps: ReadingDependencies): Promise<boolean> {
  const extraction: PostExtraction = await deps.extractor.extract({
    text: post.text,
    postedAt: post.postedAt,
    knownProjects: catalog.known.list,
  });
  const context = {
    text: post.text,
    postedAt: post.postedAt,
    now: new Date(deps.clock.now()),
    cards: catalog.cards,
    candidates: catalog.candidates,
    answeredCards: await answeredCards(post, deps.store),
  };
  const proposals = proposalsOf(extraction, context).map((draft) => ({
    projectId: draft.projectId,
    candidateId: draft.candidateId,
    name: draft.project.name.slice(0, NAME_LIMIT),
    project: draft.project,
  }));
  await deps.store.saveReading(post.source, post.id, extraction.kind, extraction.summary, proposals);
  return proposals.some((proposal) => proposal.projectId === null && proposal.candidateId === null);
}

/** The links of a stored project, when it has them. */
function linksOf(project: unknown): string[] {
  if (typeof project !== 'object' || project === null || !('links' in project)) return [];
  const { links } = project;
  return Array.isArray(links) ? links.filter((link): link is string => typeof link === 'string') : [];
}

/** The name most of a group's proposals use (the first of those on a tie). */
function commonName(items: readonly { readonly name: string }[]): string {
  const counts = new Map<string, number>();
  for (const { name } of items) counts.set(name, (counts.get(name) ?? 0) + 1);
  let best = items[0]?.name ?? '';
  for (const [name, n] of counts) if (n > (counts.get(best) ?? 0)) best = name;
  return best;
}

/**
 * The open proposals for a new card from before the radar (A8c) become signals of candidates: grouped
 * by project like the inbox grouped them, each group joins the candidate that is the same project or
 * makes a new one. Once done, there is nothing left to adopt. Returns the groups adopted.
 */
export async function adoptOrphanProposals(store: AirdropStore): Promise<number> {
  const orphans = await store.orphanProposals();
  if (orphans.length === 0) return 0;
  const items = orphans.map((orphan) => ({ ...orphan, projectId: null, links: linksOf(orphan.project) }));
  const groups = groupProposals(items, await store.candidates());
  for (const group of groups) {
    await store.adopt(
      group.items.map((item) => item.id),
      group.cardId,
      commonName(group.items),
    );
  }
  return groups.length;
}

/**
 * A few pending posts read by the model, oldest first (a reply after the post it answers), each
 * turned into news for the cards and signals for the radar's candidates (A8c). A failure about one post is counted on it; a failure of
 * the service (rate limit, network) stops the run, and the job fails. Returns the posts read.
 */
export async function readPendingPosts(deps: ReadingDependencies): Promise<number> {
  await adoptOrphanProposals(deps.store);
  const posts = await deps.store.pendingPosts(POSTS_PER_RUN);
  if (posts.length === 0) return 0;
  const cards = await deps.store.cards();
  const candidates = await deps.store.candidates();
  const catalog: Catalog = { cards, candidates, known: new KnownNames(cards.map((card) => card.name)) };
  catalog.known.add(candidates.slice(0, CANDIDATE_NAMES).map((candidate) => candidate.name));
  let read = 0;
  for (const post of posts) {
    try {
      if (await readPost(post, catalog, deps)) {
        // The next posts about it find the new candidate, and the model keeps its name.
        catalog.candidates = await deps.store.candidates();
        catalog.known.add(catalog.candidates.slice(0, CANDIDATE_NAMES).map((candidate) => candidate.name));
      }
      read++;
    } catch (error) {
      if (!isPostFailure(error)) throw error;
      await deps.store.recordFailure(post.source, post.id, failureReason(error), MAX_ATTEMPTS);
    }
  }
  return read;
}
