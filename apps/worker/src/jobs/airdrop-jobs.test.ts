import type {
  AirdropExtractor,
  CardRef,
  CuratedFeedProvider,
  ExtractedProject,
  FeedPost,
  PostExtraction,
  ReadProject,
} from '@defigents/core';
import { ProviderError } from '@defigents/providers';
import { describe, expect, it } from 'vitest';
import { runChannel } from '../airdrops.ts';
import {
  adoptOrphanProposals,
  FIRST_READ_MS,
  MAX_ATTEMPTS,
  POSTS_PER_RUN,
  readPendingPosts,
  referencedPosts,
  type AirdropStore,
  type OrphanProposal,
  type PendingPost,
  type ProposalRecord,
} from './airdrop-jobs.ts';
import { MAX_PAGES, readChannel } from './channel-reading.ts';

const SOURCE = 'telegram:example';
const NOW = Date.UTC(2026, 11, 9);
const clock = { now: () => NOW, sleep: () => Promise.resolve() };
const DAY = 86_400_000;

function feedPost(id: number, ageMs = 0, replyTo: number | null = null): FeedPost {
  return {
    id,
    postedAt: new Date(NOW - ageMs),
    text: `Post ${String(id)}`,
    url: `https://t.me/example/${String(id)}`,
    replyTo,
    imageUrl: null,
  };
}

/** A channel of posts 1..last, read in pages of `size`, newest first. */
function channel(posts: readonly FeedPost[], size = 3): CuratedFeedProvider & { pages: (number | undefined)[] } {
  const pages: (number | undefined)[] = [];
  return {
    id: 'channel',
    source: SOURCE,
    pages,
    page: (before) => {
      pages.push(before);
      const older = posts.filter((p) => before === undefined || p.id < before).sort((a, b) => b.id - a.id);
      return Promise.resolve(older.slice(0, size));
    },
  };
}

interface Saved {
  readonly postId: number;
  readonly kind: string;
  readonly proposals: ProposalRecord[];
}

class MemoryStore implements AirdropStore {
  readonly stored: FeedPost[] = [];
  readonly saved: Saved[] = [];
  readonly failures: { postId: number; error: string; maxAttempts: number }[] = [];
  pending: PendingPost[] = [];
  cardList: CardRef[] = [];
  /** Newest first, as the database gives them. */
  candidateList: CardRef[] = [];
  orphans: OrphanProposal[] = [];
  readonly adopted: { ids: readonly string[]; candidateId: string | null; name: string }[] = [];
  readonly postCards = new Map<number, string[]>();

  newestPost(): Promise<number | null> {
    return Promise.resolve(this.stored.length === 0 ? null : Math.max(...this.stored.map((p) => p.id)));
  }
  recordPosts(_source: string, posts: readonly FeedPost[]): Promise<number> {
    this.stored.push(...posts);
    return Promise.resolve(posts.length);
  }
  pendingPosts(limit: number): Promise<PendingPost[]> {
    return Promise.resolve(this.pending.slice(0, limit));
  }
  cards(): Promise<CardRef[]> {
    return Promise.resolve(this.cardList);
  }
  candidates(): Promise<CardRef[]> {
    return Promise.resolve([...this.candidateList]);
  }
  orphanProposals(): Promise<OrphanProposal[]> {
    return Promise.resolve(this.orphans.filter((o) => !this.adopted.some((a) => a.ids.includes(o.id))));
  }
  adopt(ids: readonly string[], candidateId: string | null, name: string): Promise<void> {
    this.adopted.push({ ids, candidateId, name });
    return Promise.resolve();
  }
  cardsOfPost(_source: string, postId: number): Promise<string[]> {
    return Promise.resolve(this.postCards.get(postId) ?? []);
  }
  saveReading(_s: string, postId: number, kind: string, _summary: string, proposals: ProposalRecord[]): Promise<void> {
    this.saved.push({ postId, kind, proposals });
    // Like the database: a proposal with neither a card nor a candidate makes a new candidate.
    for (const p of proposals.filter((p) => p.projectId === null && p.candidateId === null)) {
      this.candidateList.unshift({ id: `cand-${String(this.candidateList.length + 1)}`, name: p.name, links: [] });
    }
    return Promise.resolve();
  }
  recordFailure(_s: string, postId: number, error: string, maxAttempts: number): Promise<void> {
    this.failures.push({ postId, error, maxAttempts });
    return Promise.resolve();
  }
}

function project(name: string): ReadProject {
  return {
    role: 'opportunity',
    name,
    ticker: null,
    category: 'perp_dex',
    chains: [],
    status: 'farming',
    raisedUsd: null,
    backers: [],
    cost: null,
    tasks: [],
    deadlines: [],
    links: ['https://example.com/ref'],
    why: '',
  };
}

/** The project as stored: without what it is to the reader. */
function stored(name: string): ExtractedProject {
  const { role, ...rest } = project(name);
  expect(role).toBe('opportunity');
  return rest;
}

function pending(id: number, text = `Post ${String(id)}`, replyTo: number | null = null): PendingPost {
  return { source: SOURCE, id, postedAt: new Date(NOW), text, replyTo };
}

function extractor(
  answer: (text: string) => PostExtraction | Error,
): AirdropExtractor & { asked: string[]; known: string[][] } {
  const asked: string[] = [];
  const known: string[][] = [];
  return {
    id: 'model',
    asked,
    known,
    extract: (request) => {
      asked.push(request.text);
      known.push([...request.knownProjects]);
      const result = answer(request.text);
      return result instanceof Error ? Promise.reject(result) : Promise.resolve(result);
    },
  };
}

describe('readChannel', () => {
  it('reads back to the newest post stored', async () => {
    const store = new MemoryStore();
    store.stored.push(feedPost(4));
    const feed = channel([1, 2, 3, 4, 5, 6, 7, 8].map((id) => feedPost(id)));
    expect(await readChannel({ feed, store, clock, firstReadMs: FIRST_READ_MS })).toBe(4);
    expect(store.stored.map((p) => p.id).sort((a, b) => a - b)).toEqual([4, 5, 6, 7, 8]);
    expect(feed.pages).toEqual([undefined, 6]);
  });

  it('goes back six months the first time, and no further', async () => {
    const store = new MemoryStore();
    const old = FIRST_READ_MS + DAY;
    const feed = channel([feedPost(1, old), feedPost(2, old), feedPost(3, DAY), feedPost(4, 0)]);
    expect(await readChannel({ feed, store, clock, firstReadMs: FIRST_READ_MS })).toBe(2);
    expect(store.stored.map((p) => p.id)).toEqual([4, 3]);
  });

  it('leaves out what a channel wrote while it was off, when only recent posts matter', async () => {
    const old = FIRST_READ_MS + DAY;
    const posts = [feedPost(1, old), feedPost(2, old), feedPost(3, DAY), feedPost(4, 0)];
    const store = new MemoryStore();
    store.stored.push(feedPost(1, old));
    const deps = { feed: channel(posts), store, clock, firstReadMs: FIRST_READ_MS, onlyRecent: true };
    expect(await readChannel(deps)).toBe(2);
    expect(store.stored.map((p) => p.id)).toEqual([1, 4, 3]);
  });

  it('stops at the oldest post and at the page cap', async () => {
    const store = new MemoryStore();
    const feed = channel([1, 2].map((id) => feedPost(id)));
    expect(await readChannel({ feed, store, clock, firstReadMs: FIRST_READ_MS })).toBe(2);
    expect(feed.pages).toEqual([undefined, 1]);

    const many = channel(
      Array.from({ length: (MAX_PAGES + 5) * 3 }, (_, i) => feedPost(i + 1)),
      3,
    );
    await readChannel({ feed: many, store: new MemoryStore(), clock, firstReadMs: FIRST_READ_MS });
    expect(many.pages).toHaveLength(MAX_PAGES);
  });

  it('stores nothing when a page fails, so no post is skipped', async () => {
    const store = new MemoryStore();
    const feed = channel([1, 2, 3, 4, 5].map((id) => feedPost(id)));
    let calls = 0;
    const failing: CuratedFeedProvider = {
      ...feed,
      page: (before) => (++calls === 2 ? Promise.reject(new Error('down')) : feed.page(before)),
    };
    await expect(readChannel({ feed: failing, store, clock, firstReadMs: FIRST_READ_MS })).rejects.toThrow('down');
    expect(store.stored).toEqual([]);
  });
});

describe('readPendingPosts', () => {
  it('turns each post into proposals, with the links the post really has', async () => {
    const store = new MemoryStore();
    store.pending = [pending(1, 'New: Example Perp https://example.com/ref'), pending(2, 'BTC to the moon')];
    store.cardList = [{ id: 'card-1', name: 'Other', links: [] }];
    const model = extractor((text) =>
      text.startsWith('New')
        ? { kind: 'new_airdrop', summary: 'A perp DEX.', projects: [project('Example Perp')] }
        : { kind: 'market_or_trading', summary: 'BTC.', projects: [project('Bitcoin')] },
    );
    expect(await readPendingPosts({ extractor: model, store, clock })).toBe(2);
    expect(store.saved).toEqual([
      {
        postId: 1,
        kind: 'new_airdrop',
        proposals: [{ projectId: null, candidateId: null, name: 'Example Perp', project: stored('Example Perp') }],
      },
      { postId: 2, kind: 'market_or_trading', proposals: [] },
    ]);
  });

  it('sends a reply to the card of the post it answers', async () => {
    const store = new MemoryStore();
    store.pending = [pending(9, 'Snapshot taken', 3)];
    store.cardList = [{ id: 'card-1', name: 'Example Perp', links: [] }];
    store.postCards.set(3, ['card-1']);
    const model = extractor(() => ({ kind: 'airdrop_update', summary: 'Snapshot.', projects: [] }));
    await readPendingPosts({ extractor: model, store, clock });
    expect(store.saved[0]?.proposals.map((p) => [p.projectId, p.name])).toEqual([['card-1', 'Example Perp']]);
  });

  it('sends a post linking an earlier one to the card of that post, and nothing it does not name', async () => {
    const store = new MemoryStore();
    store.pending = [
      pending(9, 'Tokenomics are out, as seen HERE https://t.me/example/3'),
      pending(10, 'EXTENDED tokenomics: 30% to the airdrop'),
    ];
    store.cardList = [{ id: 'card-1', name: 'Imperial', links: [] }];
    store.postCards.set(3, ['card-1']);
    const model = extractor(() => ({ kind: 'airdrop_update', summary: '', projects: [project('Imperial')] }));
    await readPendingPosts({ extractor: model, store, clock });
    expect(store.saved.map((s) => s.proposals.map((p) => p.projectId))).toEqual([['card-1'], []]);
  });

  it('tells the model the names of the cards and of the candidates, also those of this run', async () => {
    const store = new MemoryStore();
    store.pending = [pending(1, 'New: Example Perp https://example.com/ref'), pending(2, 'More on Example Perp')];
    store.cardList = [{ id: 'card-1', name: 'Pacifica', links: [] }];
    store.candidateList = [
      { id: 'cand-imperial', name: 'Imperial', links: [] },
      { id: 'cand-pacifica', name: 'pacifica', links: [] },
    ];
    const model = extractor(() => ({ kind: 'new_airdrop', summary: '', projects: [project('Example Perp')] }));
    await readPendingPosts({ extractor: model, store, clock });
    expect(model.known).toEqual([
      ['Pacifica', 'Imperial'],
      ['Pacifica', 'Imperial', 'Example Perp'],
    ]);
    // The second post is a signal of the candidate the first one made.
    expect(store.saved.map((s) => s.proposals.map((p) => p.candidateId))).toEqual([[null], ['cand-3']]);
  });

  it('makes the proposals from before the radar signals of candidates, grouped by project', async () => {
    const store = new MemoryStore();
    const orphan = (id: string, name: string, postId: number, replyTo: number | null = null): OrphanProposal => ({
      id,
      name,
      project: { name, links: [] },
      source: SOURCE,
      postId,
      replyTo,
    });
    store.orphans = [
      orphan('p1', 'TxFlow', 1),
      orphan('p2', 'Saturn', 2),
      orphan('p3', 'TxFlow Season 2', 3),
      orphan('p4', 'Tx', 4, 1),
    ];
    store.candidateList = [{ id: 'cand-saturn', name: 'Saturn Finance', links: [] }];
    expect(await adoptOrphanProposals(store)).toBe(2);
    expect(store.adopted).toEqual([
      { ids: ['p1', 'p3', 'p4'], candidateId: null, name: 'TxFlow' },
      { ids: ['p2'], candidateId: 'cand-saturn', name: 'Saturn' },
    ]);
    expect(await adoptOrphanProposals(store)).toBe(0);
  });

  it('cuts names longer than the catalog allows', async () => {
    const store = new MemoryStore();
    const long = 'x'.repeat(120);
    store.pending = [pending(1, `New: ${long}`)];
    const model = extractor(() => ({ kind: 'new_airdrop', summary: '', projects: [project(long)] }));
    await readPendingPosts({ extractor: model, store, clock });
    expect(store.saved[0]?.proposals[0]?.name).toHaveLength(80);
  });

  it('counts a failure about a post on it, and goes on', async () => {
    const store = new MemoryStore();
    store.pending = [pending(1, 'bad'), pending(2)];
    const model = extractor((text) =>
      text === 'bad'
        ? new ProviderError('model', 'invalid-response', 'not the schema')
        : { kind: 'other', summary: '', projects: [] },
    );
    expect(await readPendingPosts({ extractor: model, store, clock })).toBe(1);
    expect(store.failures).toEqual([{ postId: 1, error: 'model: not the schema', maxAttempts: MAX_ATTEMPTS }]);
    expect(store.saved.map((s) => s.postId)).toEqual([2]);
  });

  it('stops at a failure of the service, without blaming the post', async () => {
    const store = new MemoryStore();
    store.pending = [pending(1), pending(2)];
    const model = extractor(() => new ProviderError('model', 'rate-limited', 'slow down'));
    await expect(readPendingPosts({ extractor: model, store, clock })).rejects.toThrow('slow down');
    expect(model.asked).toHaveLength(1);
    expect(store.failures).toEqual([]);
  });

  it('reads a batch at a time', async () => {
    const store = new MemoryStore();
    store.pending = Array.from({ length: POSTS_PER_RUN + 5 }, (_, i) => pending(i + 1));
    const model = extractor(() => ({ kind: 'other', summary: '', projects: [] }));
    expect(await readPendingPosts({ extractor: model, store, clock })).toBe(POSTS_PER_RUN);
  });
});

describe('runChannel', () => {
  it('reads the posts waiting even when the channel fails, then fails', async () => {
    const store = new MemoryStore();
    store.pending = [pending(1)];
    const feed: CuratedFeedProvider = { id: 'channel', source: SOURCE, page: () => Promise.reject(new Error('down')) };
    const model = extractor(() => ({ kind: 'other', summary: '', projects: [] }));
    await expect(runChannel({ feed, extractor: model, store, clock })).rejects.toThrow('down');
    expect(store.saved).toHaveLength(1);
  });

  it('only stores the posts without a model', async () => {
    const store = new MemoryStore();
    store.pending = [pending(1)];
    const feed = channel([feedPost(1), feedPost(2)]);
    expect(await runChannel({ feed, extractor: undefined, store, clock })).toBe(2);
    expect(store.saved).toEqual([]);
  });
});

describe('referencedPosts', () => {
  it('finds the post answered and the posts of the same channel linked, not itself nor others', () => {
    const text = 'see https://t.me/example/3, https://t.me/s/Example/4, https://t.me/other/5, t.me/example/9';
    expect(referencedPosts({ source: SOURCE, id: 9, text, replyTo: 2 })).toEqual([2, 3, 4]);
  });
});
