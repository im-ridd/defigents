import { newsResponse, type CreateInviteResponse, type NewsResponse } from '@defigents/api-contract';
import type { NewsStoryDraft } from '@defigents/core';
import { keepNewsPost, leaveOutNewsPost, recordNewsImage, recordNewsPosts } from '@defigents/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { acceptInvite, setupAccount, startApp, type TestApp, type TestClient } from './support/harness.ts';

const HOUR = 3_600_000;
const NOW = Date.now();
const FIRST = 'telegram:cointelegraph';
const SECOND = 'telegram:WatcherGuru';
const JPEG = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);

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
  t = await startApp({});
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
  it('are only for the operator, pictures included', async () => {
    expect((await bob.get('/api/news')).status).toBe(404);
    expect((await bob.getRaw('/api/news/images/WatcherGuru/2')).status).toBe(404);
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
