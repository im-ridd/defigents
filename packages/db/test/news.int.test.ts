import type { FeedPost, NewsStoryDraft } from '@defigents/core';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DatabaseHandle } from '../src/client.ts';
import {
  addNewsSource,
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
  removeNewsSource,
  turnNewsSource,
} from '../src/news.ts';
import { newsImages, newsPosts, newsSources, newsStories } from '../src/schema/index.ts';
import { appDatabase, expectDbRefusal } from './helpers.ts';

const SOURCE = 'telegram:cointelegraph';
const DAY = 86_400_000;
const at = (minutes: number): Date => new Date(Date.now() - DAY + minutes * 60_000);

const post = (id: number, extra: Partial<FeedPost> = {}): FeedPost => ({
  id,
  postedAt: at(id),
  text: `Post ${String(id)}`,
  url: `https://t.me/cointelegraph/${String(id)}`,
  replyTo: null,
  imageUrl: null,
  ...extra,
});

const STORY: NewsStoryDraft = {
  title: 'Exchange reports a theft',
  summary: 'An exchange says funds were stolen.',
  topic: 'security',
  reach: 'crypto',
  importance: 2,
  coins: ['BTC'],
};

let handle: DatabaseHandle;

beforeAll(() => {
  handle = appDatabase();
});

afterAll(async () => {
  await handle.close();
});

const stored = async (id: number) =>
  (await handle.db.select().from(newsPosts).where(eq(newsPosts.postId, id))).find((row) => row.source === SOURCE);

describe('the news of the channels', () => {
  it('starts from the four channels chosen by the user', async () => {
    expect(await enabledNewsSources(handle.db)).toEqual([
      'telegram:TheCryptoGateway',
      'telegram:WatcherGuru',
      'telegram:cointelegraph',
      'telegram:news_crypto',
    ]);
  });

  it('reads the channels that are on, one row for each however it is spelled', async () => {
    const extra = 'telegram:ExtraChannel';
    await addNewsSource(handle.db, extra, 'Extra');
    await recordNewsPosts(handle.db, extra, [post(500)]);
    const reads = async () => ({
      listed: (await enabledNewsSources(handle.db)).filter((s) => s.toLowerCase() === extra.toLowerCase()),
      waiting: (await pendingNewsPosts(handle.db, 50)).filter((p) => p.source === extra).length,
    });
    expect(await reads()).toEqual({ listed: [extra], waiting: 1 });
    expect(await turnNewsSource(handle.db, 'telegram:extrachannel', false)).toBe(true);
    expect(await reads()).toEqual({ listed: [], waiting: 0 });
    await addNewsSource(handle.db, 'telegram:extrachannel', 'Extra again');
    expect(await reads()).toEqual({ listed: [extra], waiting: 1 });
    expect(await removeNewsSource(handle.db, extra)).toBe(true);
    expect(await reads()).toEqual({ listed: [], waiting: 0 });
    expect(await turnNewsSource(handle.db, extra, true)).toBe(false);
    expect(await removeNewsSource(handle.db, extra)).toBe(false);
  });

  it('leaves the list to its functions', async () => {
    await expectDbRefusal(handle.db.delete(newsSources), /permission denied/);
  });

  it('stores each post once, only of a known channel, without an image address that is not https', async () => {
    const posts = [
      post(1, { imageUrl: 'https://cdn.example/a.jpg' }),
      post(2, { imageUrl: 'http://cdn.example/b.jpg' }),
    ];
    expect(await recordNewsPosts(handle.db, SOURCE, posts)).toBe(2);
    expect(await recordNewsPosts(handle.db, SOURCE, [...posts, post(3)])).toBe(1);
    expect(await recordNewsPosts(handle.db, 'telegram:unknown_channel', [post(9)])).toBe(0);
    expect(await newestNewsPost(handle.db, SOURCE)).toBe(3);
    expect((await stored(1))?.imageUrl).toBe('https://cdn.example/a.jpg');
    expect((await stored(2))?.imageUrl).toBeNull();
    expect((await pendingNewsPosts(handle.db, 10)).map((p) => p.id)).toEqual([1, 2, 3]);
  });

  it('joins the posts about the same fact: later date, more coins, higher importance, same words', async () => {
    const first = await keepNewsPost(handle.db, { source: SOURCE, id: 1 }, null, STORY);
    expect(first).not.toBeNull();
    const again = { ...STORY, title: 'Another headline', importance: 3 as const, coins: ['ETH', 'BTC'] };
    expect(await keepNewsPost(handle.db, { source: SOURCE, id: 2 }, first, again)).toBe(first);
    const [story] = await handle.db.select().from(newsStories);
    expect(story).toMatchObject({ title: STORY.title, importance: 3, coins: ['BTC', 'ETH'] });
    expect(story?.lastPostedAt.getTime()).toBeGreaterThan(story?.firstPostedAt.getTime() ?? 0);
    expect(await recentNewsStories(handle.db, new Date(Date.now() - 2 * DAY), 5)).toEqual([
      { id: first, title: STORY.title, summary: STORY.summary },
    ]);
    expect(await recentNewsStories(handle.db, new Date(), 5)).toEqual([]);
  });

  it('reads a post once: nothing changes one already kept', async () => {
    expect(await keepNewsPost(handle.db, { source: SOURCE, id: 1 }, null, STORY)).toBeNull();
    await leaveOutNewsPost(handle.db, { source: SOURCE, id: 1 }, 'promotion', true);
    expect((await stored(1))?.state).toBe('kept');
  });

  it('says why a post is left out, and counts only what the model read', async () => {
    const before = await newsModelReads(handle.db, new Date(Date.now() - DAY));
    await leaveOutNewsPost(handle.db, { source: SOURCE, id: 3 }, 'automatic', false);
    expect(await stored(3)).toMatchObject({ state: 'left_out', reason: 'automatic', byModel: false });
    expect(await newsModelReads(handle.db, new Date(Date.now() - DAY))).toBe(before);
    expect(before).toBe(2);
  });

  it('gives up on a post after the attempts given', async () => {
    await recordNewsPosts(handle.db, SOURCE, [post(4)]);
    await recordNewsFailure(handle.db, { source: SOURCE, id: 4 }, 'invalid answer', 2);
    expect(await stored(4)).toMatchObject({ state: 'pending', attempts: 1 });
    await recordNewsFailure(handle.db, { source: SOURCE, id: 4 }, 'invalid answer', 2);
    expect(await stored(4)).toMatchObject({ state: 'failed', attempts: 2, lastError: 'invalid answer' });
  });

  it('keeps one picture per kept post, and asks once about one that cannot be used', async () => {
    const since = new Date(Date.now() - 2 * DAY);
    const missing = async () => (await missingNewsImages(handle.db, since, 10)).map((p) => p.id);
    await recordNewsPosts(handle.db, SOURCE, [post(6, { imageUrl: 'https://cdn.example/c.jpg' })]);
    // Post 2 has no usable address; 6 is still waiting to be read.
    expect(await missing()).toEqual([1]);
    const bytes = Uint8Array.of(0xff, 0xd8, 0xff);
    await recordNewsImage(handle.db, { source: SOURCE, id: 6 }, { mime: 'image/jpeg', bytes });
    expect(await handle.db.select().from(newsImages)).toEqual([]);
    await recordNewsImage(handle.db, { source: SOURCE, id: 1 }, { mime: 'image/jpeg', bytes });
    await keepNewsPost(handle.db, { source: SOURCE, id: 6 }, null, STORY);
    expect(await missing()).toEqual([6]);
    await recordNewsImage(handle.db, { source: SOURCE, id: 6 }, null);
    expect(await missing()).toEqual([]);
    const [first] = await handle.db.select().from(newsImages).where(eq(newsImages.postId, 1));
    expect(first?.mime).toBe('image/jpeg');
    expect(new Uint8Array(first?.bytes ?? [])).toEqual(bytes);
    // Stored just now: none is a month old.
    expect(await forgetNewsImages(handle.db, 30)).toBe(0);
    await expectDbRefusal(handle.db.delete(newsImages), /permission denied/);
  });

  it('refuses a story that cannot be one, and any other way to write', async () => {
    await recordNewsPosts(handle.db, SOURCE, [post(5)]);
    const wrong = { ...STORY, topic: 'gossip' as 'market' };
    await expectDbRefusal(keepNewsPost(handle.db, { source: SOURCE, id: 5 }, null, wrong), /news_stories_values/);
    await expectDbRefusal(handle.db.delete(newsPosts), /permission denied/);
  });
});
