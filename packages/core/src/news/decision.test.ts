import { describe, expect, it } from 'vitest';
import { couldBeSameStory, inventedFigures, isAutomaticPost, newsDecision } from './decision.ts';
import type { NewsReading, RecentStory } from './model.ts';

const POST = {
  text: 'JUST IN: Example Exchange confirms $80 million was stolen from its corporate funds. @SomeChannel',
  postedAt: new Date('2026-12-29T10:00:00Z'),
};

const reading = (extra: Partial<NewsReading> = {}): NewsReading => ({
  verdict: 'news',
  reach: 'crypto',
  topic: 'security',
  importance: 2,
  title: 'Example Exchange confirms theft of $80 million',
  summary: 'The funds belonged to the company.',
  coins: ['$btc', 'BTC', 'not a ticker'],
  sameAs: null,
  ...extra,
});

const STORY: RecentStory = { id: 's1', title: 'Hackers rob Example Exchange', summary: 'Corporate funds are gone.' };

describe('isAutomaticPost', () => {
  it.each([
    '📊 JUST IN : Bitcoin hits $46,000\n\n@BTC_Tick',
    '🚀 Top Trending Coins (Today) \n\n1. ONDO',
    '📊 Market Overview: \n\nBTC : $47233',
    '📊 Crypto Fear and Greed Index \n\n🧭 Index Value : 13',
    '📊 ETF Flows : 22 Dec 2026\n\n🔻 BTC ETFs : -$84.5M',
    '🚨Ci vediamo LIVE alle 20! \n\nCi aggiorniamo',
  ])('knows the posts a program writes: %s', (text) => {
    expect(isAutomaticPost(text)).toBe(true);
  });

  it.each([
    '',
    'JUST IN : 💰 Bitcoin hits 1 million daily transactions for the first time ever',
    'BREAKING: Bitcoin reclaims $50,000',
    'JUST IN: Bitcoin hits $50,000 after the rate decision',
    POST.text,
  ])('leaves the others to the model: %s', (text) => {
    expect(isAutomaticPost(text)).toBe(false);
  });
});

describe('inventedFigures', () => {
  it('takes the same figure however it is written', () => {
    expect(
      inventedFigures('$500 million, 1.56 million BTC, 5,461', '$500,000,000 e 1,56 milioni di BTC, 5461'),
    ).toEqual([]);
  });

  it('finds the figures the source does not have, but not small numbers that may be words', () => {
    expect(inventedFigures('Four banks lost 35 million in 2026', 'Four banks lost money')).toEqual(['35', '2026']);
    expect(inventedFigures('4 banks', 'Four banks')).toEqual([]);
  });
});

describe('couldBeSameStory', () => {
  it('wants a name or a figure in common, not a word every story has', () => {
    expect(couldBeSameStory('Trump attacks Cuba', 'US military strikes Cuba')).toBe(true);
    expect(couldBeSameStory('Bitcoin and crypto fall', 'New crypto law for Bitcoin')).toBe(false);
  });
});

describe('newsDecision', () => {
  it('keeps a fact about crypto as a new story, with clean tickers', () => {
    expect(newsDecision(reading(), POST, [STORY])).toEqual({
      kind: 'new-story',
      story: {
        title: 'Example Exchange confirms theft of $80 million',
        summary: 'The funds belonged to the company.',
        topic: 'security',
        reach: 'crypto',
        importance: 2,
        coins: ['BTC'],
      },
    });
  });

  it('leaves out what is not news, saying what it is', () => {
    expect(newsDecision(reading({ verdict: 'promotion' }), POST, [])).toEqual({
      kind: 'left-out',
      reason: 'promotion',
    });
  });

  it('keeps facts outside crypto only when they are of the greatest importance for the world', () => {
    const kindOf = (extra: Partial<NewsReading>) => newsDecision(reading(extra), POST, []);
    expect(kindOf({ reach: 'other', importance: 3 })).toEqual({ kind: 'left-out', reason: 'off_topic' });
    expect(kindOf({ reach: 'world', importance: 2 })).toEqual({ kind: 'left-out', reason: 'off_topic' });
    expect(kindOf({ reach: 'world', importance: 3 }).kind).toBe('new-story');
  });

  it('does not trust a figure the post does not have, nor an empty title', () => {
    const unreliable = { kind: 'left-out', reason: 'unreliable' };
    expect(newsDecision(reading({ summary: 'About 350 accounts were hit.' }), POST, [])).toEqual(unreliable);
    expect(newsDecision(reading({ summary: 'The largest theft of 2026.' }), POST, []).kind).toBe('new-story');
    expect(newsDecision(reading({ title: ' https://scam.example ' }), POST, [])).toEqual(unreliable);
  });

  it('takes links and channel names out of the words, and cuts them to size', () => {
    const summary = `Read (https://scam.example/x) by @SomeChannel ${'word '.repeat(200)}`;
    const decision = newsDecision(reading({ summary }), POST, []);
    const written = decision.kind === 'new-story' ? decision.story.summary : '';
    expect(written).toMatch(/^Read by word word .*…$/);
    expect(written.length).toBeLessThanOrEqual(500);
  });

  it('adds the post to the story the model names, when the two can be the same', () => {
    expect(newsDecision(reading({ sameAs: 's1' }), POST, [STORY])).toMatchObject({ kind: 'same-story', storyId: 's1' });
    const other: RecentStory = { id: 's2', title: 'Senate votes on stablecoins', summary: '' };
    expect(newsDecision(reading({ sameAs: 's2' }), POST, [other]).kind).toBe('new-story');
    expect(newsDecision(reading({ sameAs: 'gone' }), POST, [STORY]).kind).toBe('new-story');
  });
});
