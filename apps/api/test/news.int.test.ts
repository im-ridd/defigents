import {
  MOST_NEWS_SOURCES,
  newsChannelPreview,
  newsResponse,
  newsSourcesResponse,
  type CreateInviteResponse,
  type NewsResponse,
  type NewsSourceView,
} from '@defigents/api-contract';
import type { NewsStoryDraft } from '@defigents/core';
import { keepNewsPost, leaveOutNewsPost, recordNewsImage, recordNewsPosts } from '@defigents/db';
import type { PreviewChannelResult } from '@defigents/jobs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { acceptInvite, setupAccount, startApp, TestClient, type TestApp } from './support/harness.ts';

const HOUR = 3_600_000;
const NOW = Date.now();
const FIRST = 'telegram:cointelegraph';
const SECOND = 'telegram:WatcherGuru';
const JPEG = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);

/** Telegram as the worker tells it: one channel more, written with capitals of its own. */
const CHANNELS: Readonly<Record<string, string>> = { deficouncil: 'DefiCouncil', watcherguru: 'WatcherGuru' };
function preview(channel: string): Promise<PreviewChannelResult> {
  const name = CHANNELS[channel.toLowerCase()] ?? (channel.startsWith('many') ? channel : undefined);
  if (name === undefined) return Promise.resolve({ status: 'unreadable' });
  const post = { text: 'Hello', url: `https://t.me/${name}/1`, postedAt: new Date(NOW).toISOString(), hasImage: false };
  return Promise.resolve({ status: 'readable', channel: name, title: `The ${name}`, posts: [post] });
}
let readings = 0;

let t: TestApp;
let alice: TestClient;
let bob: TestClient;

const story = (title: string, extra: Partial<NewsStoryDraft> = {}): NewsStoryDraft => ({
  title,
  summary: `${title}, in more words.`,
  topic: 'market',
  reach: 'crypto',
  importance: 2,
  coins: ['BTC'],
  ...extra,
});

/** Stores a post as the worker does. */
async function posted(source: string, id: number, hoursAgo: number, text = `Post ${String(id)}`): Promise<void> {
  await recordNewsPosts(t.database.db, source, [
    {
      id,
      postedAt: new Date(NOW - hoursAgo * HOUR),
      text,
      url: `https://t.me/${source.slice(9)}/${String(id)}`,
      replyTo: null,
      imageUrl: 'https://cdn4.telesco.pe/file/a.jpg',
    },
  ]);
}

async function news(): Promise<NewsResponse> {
  const response = await alice.get('/api/news');
  expect(response.status, JSON.stringify(response.body).slice(0, 500)).toBe(200);
  return newsResponse.parse(response.body);
}

beforeAll(async () => {
  t = await startApp(
    {},
    {
      channelChecker: { preview },
      newsReadKickoff: () => {
        readings++;
        return Promise.resolve();
      },
    },
  );
  alice = (await setupAccount(t.app, 'Alice news')).client;
  const invite = (await alice.post('/api/invites', {})).body as CreateInviteResponse;
  bob = (await acceptInvite(t.app, invite.url, 'Bob news')).client;
  const { db } = t.database;
  await posted(FIRST, 1, 5);
  await posted(SECOND, 2, 3);
  const theft = await keepNewsPost(
    db,
    { source: FIRST, id: 1 },
    null,
    story('Exchange robbed', { topic: 'security', importance: 3 }),
  );
  await keepNewsPost(db, { source: SECOND, id: 2 }, theft, story('Told again'));
  await recordNewsImage(db, { source: FIRST, id: 1 }, null);
  await recordNewsImage(db, { source: SECOND, id: 2 }, { mime: 'image/jpeg', bytes: JPEG });
  await posted(FIRST, 3, 1);
  await keepNewsPost(db, { source: FIRST, id: 3 }, null, story('Small update', { importance: 1 }));
  await posted(FIRST, 4, 100);
  await keepNewsPost(db, { source: FIRST, id: 4 }, null, story('Old story'));
  await posted(FIRST, 5, 2, `Buy my course (https://t.me/scam) ${'x'.repeat(400)}`);
  await leaveOutNewsPost(db, { source: FIRST, id: 5 }, 'promotion', true);
  await posted(FIRST, 6, 1);
});

afterAll(async () => {
  await t.close();
});

describe('the news (ADR 0066)', () => {
  it('are for every account, pictures included, and for nobody outside', async () => {
    const seen = newsResponse.parse((await bob.get('/api/news')).body);
    expect(seen.stories.length).toBeGreaterThan(0);
    // What was left out, scams too, is only for the operator.
    expect(seen.leftOut).toEqual([]);
    expect((await bob.getRaw('/api/news/images/WatcherGuru/2')).status).toBe(200);
    const visitor = new TestClient(t.app);
    expect((await visitor.get('/api/news')).status).toBe(401);
    expect((await visitor.getRaw('/api/news/images/WatcherGuru/2')).status).toBe(401);
  });

  it('list the stories of the last days, with who told them and the picture that can be shown', async () => {
    const { stories, front, waiting, channels } = await news();
    expect(stories.map((s) => s.title)).toEqual(['Small update', 'Exchange robbed']);
    expect(stories[1]).toMatchObject({
      topic: 'security',
      importance: 3,
      image: { channel: 'WatcherGuru', postId: 2 },
      sources: [
        { title: 'Cointelegraph', url: 'https://t.me/cointelegraph/1' },
        { title: 'Watcher Guru', url: 'https://t.me/WatcherGuru/2' },
      ],
    });
    expect(stories[0]?.image).toBeNull();
    // The important one leads, even if older.
    expect(front).toEqual([stories[1]?.id, stories[0]?.id]);
    expect(waiting).toBe(1);
    expect(channels).toHaveLength(4);
  });

  it('say what was left out and why, with the start of the post only', async () => {
    const { leftOut } = await news();
    expect(leftOut).toHaveLength(1);
    expect(leftOut[0]).toMatchObject({ reason: 'promotion', source: { title: 'Cointelegraph' } });
    expect(leftOut[0]?.text).toHaveLength(200);
    expect(leftOut[0]?.text).not.toContain('https:');
  });

  it('serve our copy of a picture, kept by the browser, and nothing else', async () => {
    const picture = await alice.getRaw('/api/news/images/WatcherGuru/2');
    expect(picture.status).toBe(200);
    expect(picture.headers).toMatchObject({
      'content-type': 'image/jpeg',
      'content-security-policy': "default-src 'none'",
    });
    expect(picture.headers['cache-control']).toContain('private');
    expect(new Uint8Array(picture.bytes)).toEqual(JPEG);
    expect((await alice.getRaw('/api/news/images/cointelegraph/1')).status).toBe(404);
    expect((await alice.getRaw('/api/news/images/cointelegraph/99')).status).toBe(404);
    expect((await alice.getRaw('/api/news/images/a.b/1')).status).toBe(400);
  });
});

describe('the channels of the news', () => {
  async function sources(response: { status: number; body: unknown }): Promise<Map<string, NewsSourceView>> {
    expect(response.status, JSON.stringify(response.body).slice(0, 500)).toBe(200);
    return Promise.resolve(new Map(newsSourcesResponse.parse(response.body).sources.map((s) => [s.channel, s])));
  }
  const list = async () => sources(await alice.get('/api/news/sources'));

  it("are the operator's to see and to change", async () => {
    expect((await bob.get('/api/news/sources')).status).toBe(404);
    expect((await bob.post('/api/news/sources', { channel: 'DefiCouncil' })).status).toBe(404);
    expect((await bob.post('/api/news/sources/preview', { channel: 'DefiCouncil' })).status).toBe(404);
    expect((await bob.patch('/api/news/sources/WatcherGuru', { enabled: false })).status).toBe(404);
    expect((await bob.delete('/api/news/sources/WatcherGuru')).status).toBe(404);
  });

  it('say what became of their posts in a week', async () => {
    const all = await list();
    expect(all.size).toBe(4);
    // The post of a hundred hours ago counts, the one still waiting does not.
    expect(all.get('cointelegraph')).toMatchObject({ enabled: true, week: { kept: 3, leftOut: 1 } });
    expect(all.get('news_crypto')).toMatchObject({ week: { kept: 0, leftOut: 0 }, lastPostedAt: null });
  });

  it('turned off, are not shown: a story stays while another channel tells it', async () => {
    const before = readings;
    const off = await sources(await alice.patch('/api/news/sources/cointelegraph', { enabled: false }));
    expect(off.get('cointelegraph')?.enabled).toBe(false);
    const { stories, leftOut, waiting, channels } = await news();
    expect(stories.map((s) => [s.title, s.sources.length])).toEqual([['Exchange robbed', 1]]);
    expect(leftOut).toEqual([]);
    expect(waiting).toBe(0);
    expect(channels).toHaveLength(3);
    expect(readings).toBe(before);
    await sources(await alice.patch('/api/news/sources/cointelegraph', { enabled: true }));
    expect(readings).toBe(before + 1);
    expect((await news()).stories).toHaveLength(2);
    expect((await alice.patch('/api/news/sources/unknown_one', { enabled: true })).status).toBe(404);
  });

  it('show what they write before they are added, and are read at once after', async () => {
    const seen = newsChannelPreview.parse(
      (await alice.post('/api/news/sources/preview', { channel: 'deficouncil' })).body,
    );
    expect(seen).toMatchObject({ channel: 'DefiCouncil', title: 'The DefiCouncil', added: false });
    expect(seen.posts).toHaveLength(1);
    const before = readings;
    const all = await sources(await alice.post('/api/news/sources', { channel: 'deficouncil' }));
    expect(all.get('DefiCouncil')).toMatchObject({ title: 'The DefiCouncil', enabled: true });
    expect(readings).toBe(before + 1);
    const known = await alice.post('/api/news/sources/preview', { channel: 'WATCHERGURU' });
    expect(newsChannelPreview.parse(known.body).added).toBe(true);
  });

  it('refuse one that cannot be read, or that is no name', async () => {
    const refused = await alice.post('/api/news/sources', { channel: 'private_group' });
    expect(refused.status).toBe(422);
    expect(refused.body).toMatchObject({ error: { code: 'CHANNEL_UNREADABLE' } });
    expect((await alice.post('/api/news/sources', { channel: '../evil' })).status).toBe(400);
  });

  it('go away with their news, which come back with them', async () => {
    const without = await sources(await alice.delete('/api/news/sources/watcherguru'));
    expect(without.has('WatcherGuru')).toBe(false);
    expect((await news()).stories.find((s) => s.title === 'Exchange robbed')?.sources).toHaveLength(1);
    expect((await alice.delete('/api/news/sources/WatcherGuru')).status).toBe(404);
    const back = await sources(await alice.post('/api/news/sources', { channel: 'watcherguru' }));
    expect(back.get('WatcherGuru')).toMatchObject({ enabled: true, week: { kept: 1 } });
  });

  it('are at most a number', async () => {
    for (let i = (await list()).size; i < MOST_NEWS_SOURCES; i++) {
      expect((await alice.post('/api/news/sources', { channel: `many_${String(i)}` })).status).toBe(200);
    }
    const full = await alice.post('/api/news/sources', { channel: 'many_more' });
    expect(full.status).toBe(409);
    // One already in the list is not one more.
    expect((await alice.post('/api/news/sources', { channel: 'DefiCouncil' })).status).toBe(200);
  });
});
