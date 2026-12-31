import type { NewsStoryView } from '@defigents/api-contract';
import { describe, expect, it } from 'vitest';
import { byDay, channelNameOf, heldTickers, newsDay, newsImageUrl, newsPage, sourceLine, toldBy } from './news.ts';

const NOW = new Date(2026, 11, 29, 20);
const at = (day: number, hour = 10): string => new Date(2026, 11, day, hour).toISOString();

const story = (id: string, extra: Partial<NewsStoryView> = {}): NewsStoryView => ({
  id,
  title: id,
  summary: '',
  topic: 'market',
  reach: 'crypto',
  importance: 2,
  coins: [],
  lastPostedAt: at(29),
  image: null,
  sources: [],
  ...extra,
});
const source = (title: string) => ({ title, url: 'https://t.me/x/1', postedAt: at(29) });

describe('newsPage', () => {
  const stories = [story('a'), story('b', { coins: ['SOL'] }), story('c', { topic: 'security' })];
  const ids = (list: readonly NewsStoryView[]): string[] => list.map((s) => s.id);

  it('shows the front page in its order, and each story once', () => {
    const page = newsPage({ front: ['c', 'a', 'gone'], stories }, 'all', new Set());
    expect([ids(page.front), ids(page.rest)]).toEqual([['c', 'a'], ['b']]);
  });

  it('searches every story with a filter, and leaves the front page there', () => {
    const only = (filter: 'mine' | 'security') => newsPage({ front: ['b', 'c'], stories }, filter, new Set(['SOL']));
    expect(only('mine')).toMatchObject({ front: [{ id: 'b' }, { id: 'c' }], rest: [{ id: 'b' }] });
    expect(only('security')).toMatchObject({ front: [{ id: 'b' }, { id: 'c' }], rest: [{ id: 'c' }] });
  });
});

describe('the words of the news', () => {
  it('knows the coins held, wrapped ones too, without spam', () => {
    const coin = { symbol: 'BTC', spam: false };
    const assets = [
      { symbol: 'wBTC', spam: false },
      { symbol: 'SCAM', spam: true },
      { symbol: null, spam: false },
    ];
    const portfolio = { coins: [coin], assets } as unknown as Parameters<typeof heldTickers>[0];
    expect([...heldTickers(portfolio)]).toEqual(['BTC', 'WBTC']);
    expect(heldTickers(undefined).size).toBe(0);
  });

  it('groups by day, today and yesterday by name', () => {
    expect(newsDay(at(27), NOW)).toBe('Sunday, Dec 27');
    const days = byDay(
      [story('a'), story('b', { lastPostedAt: at(29, 1) }), story('c', { lastPostedAt: at(28) })],
      NOW,
    );
    expect(days.map((d) => [d.day, d.stories.length])).toEqual([
      ['Today', 2],
      ['Yesterday', 1],
    ]);
  });

  it('names who told it once each', () => {
    expect(toldBy(story('a', { sources: [source('Cointelegraph')] }))).toBe('Cointelegraph');
    const three = [source('Cointelegraph'), source('Watcher Guru'), source('Watcher Guru')];
    expect(toldBy(story('a', { sources: three }))).toBe('Cointelegraph + 1');
  });

  it('asks us for the pictures, never Telegram', () => {
    expect(newsImageUrl({ channel: 'WatcherGuru', postId: 7 })).toBe('/api/news/images/WatcherGuru/7');
  });
});

describe('channelNameOf', () => {
  it.each([
    ['Cointelegraph', 'Cointelegraph'],
    [' @WatcherGuru ', 'WatcherGuru'],
    ['t.me/WatcherGuru', 'WatcherGuru'],
    ['https://t.me/s/WatcherGuru', 'WatcherGuru'],
    ['https://t.me/WatcherGuru/1234?single', 'WatcherGuru'],
    ['https://telegram.me/WatcherGuru/', 'WatcherGuru'],
  ])('reads %s', (text, name) => {
    expect(channelNameOf(text)).toBe(name);
  });

  it.each(['', 'abc', 'two words', 'https://example.com/news', 't.me/+AbCdEf12345', 't.me/joinchat/AbCdEf12345'])(
    'refuses "%s"',
    (text) => {
      expect(channelNameOf(text)).toBeUndefined();
    },
  );
});

describe('sourceLine', () => {
  it('counts the week and dates the last post', () => {
    const line = sourceLine({ week: { kept: 42, leftOut: 18 }, lastPostedAt: at(29, 18) }, NOW.getTime());
    expect(line).toBe('42 kept · 18 left out · posted 2 h ago');
    expect(sourceLine({ week: { kept: 0, leftOut: 0 }, lastPostedAt: null })).toBe('Not read yet');
  });
});
