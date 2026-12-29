import type {
  CuratedFeedProvider,
  FeedPost,
  LeftOutReason,
  NewsReader,
  NewsReading,
  RecentStory,
} from '@defigents/core';
import type { NewsPostRef, PendingNewsPost } from '@defigents/db';
import { ProviderError } from '@defigents/providers';
import { describe, expect, it } from 'vitest';
import {
  FIRST_READ_MS,
  MAX_ATTEMPTS,
  MODEL_READS_PER_DAY,
  POSTS_PER_RUN,
  readPendingNews,
  runNews,
  type NewsStore,
} from './news-jobs.ts';

const NOW = Date.UTC(2026, 11, 29, 21);
const HOUR = 3_600_000;
const clock = { now: () => NOW, sleep: () => Promise.resolve() };
const SOURCE = 'telegram:first';

const pending = (id: number, text = `Fact number ${String(id)}`): PendingNewsPost => ({
  source: SOURCE,
  id,
  postedAt: new Date(NOW - HOUR + id),
  text,
});

class MemoryStore implements NewsStore {
  sourceList: string[] = [SOURCE];
  waiting: PendingNewsPost[] = [];
  stories: RecentStory[] = [];
  reads = 0;
  readonly recorded: FeedPost[] = [];
  readonly left: { id: number; reason: LeftOutReason; byModel: boolean }[] = [];
  readonly kept: { id: number; storyId: string | null; title: string }[] = [];
  readonly failed: { id: number; maxAttempts: number }[] = [];

  sources = () => Promise.resolve(this.sourceList);
  newestPost = () => Promise.resolve(null);
  recordPosts = (_source: string, posts: readonly FeedPost[]) => {
    this.recorded.push(...posts);
    return Promise.resolve(posts.length);
  };
  pendingPosts = (limit: number) => Promise.resolve(this.waiting.slice(0, limit));
  recentStories = () => Promise.resolve([...this.stories]);
  modelReads = () => Promise.resolve(this.reads);
  leaveOut = (post: NewsPostRef, reason: LeftOutReason, byModel: boolean) => {
    this.left.push({ id: post.id, reason, byModel });
    return Promise.resolve();
  };
  keep = (post: NewsPostRef, storyId: string | null, story: { title: string; summary: string }) => {
    this.kept.push({ id: post.id, storyId, title: story.title });
    const id = storyId ?? `story-${String(post.id)}`;
    if (storyId === null) this.stories.unshift({ id, title: story.title, summary: story.summary });
    return Promise.resolve(id);
  };
  recordFailure = (post: NewsPostRef, _error: string, maxAttempts: number) => {
    this.failed.push({ id: post.id, maxAttempts });
    return Promise.resolve();
  };
}

type Answer = Partial<NewsReading> | Error;

/** A model that answers by the post's text; a fact of its own unless told otherwise. */
function model(answers: Record<string, Answer> = {}): NewsReader & { asked: string[] } {
  const asked: string[] = [];
  return {
    id: 'model',
    asked,
    read: ({ text }) => {
      asked.push(text);
      const answer = answers[text] ?? {};
      if (answer instanceof Error) return Promise.reject(answer);
      return Promise.resolve({
        verdict: 'news',
        reach: 'crypto',
        topic: 'market',
        importance: 2,
        title: text,
        summary: '',
        coins: [],
        sameAs: null,
        ...answer,
      });
    },
  };
}

const quiet: CuratedFeedProvider = { id: 'feed', source: SOURCE, page: () => Promise.resolve([]) };
const deps = (store: NewsStore, reader?: NewsReader) => ({ store, reader, clock, feedOf: () => quiet });

describe('readPendingNews', () => {
  it('leaves out automatic and empty posts without asking the model', async () => {
    const store = new MemoryStore();
    store.waiting = [pending(1, '🚀 Top Trending Coins (Today)'), pending(2, ' '), pending(3)];
    const reader = model();
    expect(await readPendingNews(deps(store, reader))).toBe(3);
    expect(store.left).toEqual([
      { id: 1, reason: 'automatic', byModel: false },
      { id: 2, reason: 'no_text', byModel: false },
    ]);
    expect(reader.asked).toEqual(['Fact number 3']);
    expect(store.kept).toEqual([{ id: 3, storyId: null, title: 'Fact number 3' }]);
  });

  it('gives the reason of what the model leaves out, and joins a fact told again in the same run', async () => {
    const store = new MemoryStore();
    store.waiting = [
      pending(1, 'Exchange robbed'),
      pending(2, 'Exchange robbed again told'),
      pending(3, 'Buy my course'),
    ];
    const reader = model({
      'Exchange robbed again told': { sameAs: 'story-1' },
      'Buy my course': { verdict: 'promotion' },
    });
    await readPendingNews(deps(store, reader));
    expect(store.kept.map((k) => k.storyId)).toEqual([null, 'story-1']);
    expect(store.left).toEqual([{ id: 3, reason: 'promotion', byModel: true }]);
  });

  it('keeps the posts waiting without a model, or once its daily share is used', async () => {
    const store = new MemoryStore();
    store.waiting = [pending(1), pending(2), pending(3, '📊 Market Overview:')];
    expect(await readPendingNews(deps(store))).toBe(1);
    store.reads = MODEL_READS_PER_DAY - 1;
    const reader = model();
    await readPendingNews(deps(store, reader));
    expect(reader.asked).toEqual(['Fact number 1']);
  });

  it('counts a bad answer on its post and goes on; stops when the service fails', async () => {
    const store = new MemoryStore();
    store.waiting = [pending(1), pending(2), pending(3)];
    const reader = model({
      'Fact number 1': new ProviderError('gemini', 'invalid-response', 'odd'),
      'Fact number 3': new ProviderError('gemini', 'rate-limited', 'slow down'),
    });
    await expect(readPendingNews(deps(store, reader))).rejects.toThrow('slow down');
    expect(store.failed).toEqual([{ id: 1, maxAttempts: MAX_ATTEMPTS }]);
    expect(store.kept.map((k) => k.id)).toEqual([2]);
  });

  it('looks at a limited number of posts per run', async () => {
    const store = new MemoryStore();
    store.waiting = Array.from({ length: POSTS_PER_RUN + 5 }, (_, i) => pending(i + 1));
    expect(await readPendingNews(deps(store, model()))).toBe(POSTS_PER_RUN);
  });
});

describe('runNews', () => {
  const post = (id: number, ageMs: number): FeedPost => ({
    id,
    postedAt: new Date(NOW - ageMs),
    text: 'x',
    url: `https://t.me/first/${String(id)}`,
    replyTo: null,
    imageUrl: null,
  });

  it('reads the other channels and the waiting posts when one does not answer, then fails', async () => {
    const store = new MemoryStore();
    store.sourceList = ['telegram:broken', SOURCE];
    store.waiting = [pending(1)];
    const feedOf = (source: string): CuratedFeedProvider => ({
      id: 'feed',
      source,
      page: () =>
        source === SOURCE
          ? Promise.resolve([post(8, HOUR), post(7, FIRST_READ_MS + HOUR)])
          : Promise.reject(new Error('no answer')),
    });
    await expect(runNews({ ...deps(store, model()), feedOf })).rejects.toThrow('no answer');
    expect(store.recorded.map((p) => p.id)).toEqual([8]);
    expect(store.kept.map((k) => k.id)).toEqual([1]);
  });

  it('returns the posts stored and dealt with', async () => {
    const store = new MemoryStore();
    store.waiting = [pending(1)];
    expect(await runNews(deps(store, model()))).toBe(1);
  });
});
