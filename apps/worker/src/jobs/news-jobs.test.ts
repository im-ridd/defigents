import type {
  CuratedFeedProvider,
  FeedPost,
  LeftOutReason,
  NewsImageProvider,
  NewsReader,
  NewsReading,
  RecentStory,
  StoredImage,
} from '@defigents/core';
import type { MissingNewsImage, NewsPostRef, PendingNewsPost } from '@defigents/db';
import { ProviderError } from '@defigents/providers';
import { describe, expect, it } from 'vitest';
import {
  copyImages,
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

  missing: MissingNewsImage[] = [];
  readonly pictures: { id: number; image: StoredImage | null }[] = [];
  missingImages = (_since: Date, limit: number) => Promise.resolve(this.missing.slice(0, limit));
  recordImage = (post: NewsPostRef, image: StoredImage | null) => {
    this.pictures.push({ id: post.id, image });
    return Promise.resolve();
  };
  forgetImages = () => Promise.resolve(0);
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
const PICTURE: StoredImage = { mime: 'image/jpeg', bytes: Uint8Array.of(0xff, 0xd8, 0xff) };
/** Every picture loads, unless its address is the kind of a failure. */
const images: NewsImageProvider = {
  id: 'images',
  image: (url) =>
    url === 'rejected' || url === 'transient' || url === 'invalid-response'
      ? Promise.reject(new ProviderError('images', url, `${url} picture`))
      : Promise.resolve(PICTURE),
};
const deps = (store: NewsStore, reader?: NewsReader) => ({ store, reader, images, clock, feedOf: () => quiet });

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

describe('copyImages', () => {
  const missing = (id: number, url = 'fine'): MissingNewsImage => ({ source: SOURCE, id, url });

  it('copies the pictures, and notes the ones that cannot be used so they are not asked for again', async () => {
    const store = new MemoryStore();
    store.missing = [missing(1), missing(2, 'rejected'), missing(3, 'invalid-response'), missing(4)];
    expect(await copyImages(deps(store))).toBe(2);
    expect(store.pictures).toEqual([
      { id: 1, image: PICTURE },
      { id: 2, image: null },
      { id: 3, image: null },
      { id: 4, image: PICTURE },
    ]);
  });

  it('leaves the rest for the next run when the server fails', async () => {
    const store = new MemoryStore();
    store.missing = [missing(1), missing(2, 'transient'), missing(3)];
    await expect(copyImages(deps(store))).rejects.toThrow('transient picture');
    expect(store.pictures.map((p) => p.id)).toEqual([1]);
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

  it('copies the pictures even when the model does not answer, then fails', async () => {
    const store = new MemoryStore();
    store.waiting = [pending(1)];
    store.missing = [{ source: SOURCE, id: 9, url: 'fine' }];
    const reader = model({ 'Fact number 1': new ProviderError('gemini', 'rate-limited', 'slow down') });
    await expect(runNews(deps(store, reader))).rejects.toThrow('slow down');
    expect(store.pictures.map((p) => p.id)).toEqual([9]);
  });

  it('returns the posts stored and dealt with', async () => {
    const store = new MemoryStore();
    store.waiting = [pending(1)];
    expect(await runNews(deps(store, model()))).toBe(1);
  });
});
