import { describe, expect, it } from 'vitest';
import type { IdeaFacts } from './signals.ts';
import { ideaWords, onTenDollars, type IdeaToTell } from './words.ts';

const AT = Date.UTC(2027, 0, 11, 4);
const facts: IdeaFacts = {
  range: { top: 3200, bottom: 3000, from: AT - 6 * 86_400_000 },
  volume: 1.84,
  btcSwings: 'agitated',
  btcDay: -0.021,
};
const short: IdeaToTell = {
  signal: 'range-break',
  plan: { coin: 'ETH', side: 'short', at: AT, entry: 2985, stop: 3105, target: 2805.123 },
  facts,
  othersOpen: 0,
};

describe('an idea in words', () => {
  it('tells the range, what speaks for and against, the plan and the past', () => {
    expect(ideaWords(short)).toEqual({
      headline: 'ETH broke out of its range',
      what: 'Range 3,000 – 3,200, held for 6 days. Closed at 2,985.',
      inFavour: ['downward breaks did better in the past', 'volume 1.8 times the usual', 'Bitcoin fell 2.1% in a day'],
      against: ['Bitcoin is agitated'],
      plan: 'Stop 3,105 (4% away), target 2,805.1.',
      past: '1,193 similar cases, 49% won, +$1.80 on average for every $10 risked',
    });
  });

  it('turns the reasons round for the other side, and warns of ideas that are one bet', () => {
    const long: IdeaToTell = {
      ...short,
      plan: { ...short.plan, side: 'long', stop: 2900, target: 3200 },
      facts: { ...facts, volume: 0.5, btcSwings: 'calm' },
      othersOpen: 3,
    };
    expect(ideaWords(long)).toMatchObject({
      inFavour: [],
      against: [
        'upward breaks made almost nothing in the past',
        'volume 0.5 times the usual',
        'Bitcoin fell 2.1% in a day',
        '3 other long ideas are open: together they are almost one bet',
      ],
    });
  });

  it('says nothing of what is as usual, nor of Bitcoin for Bitcoin itself', () => {
    const plain = { range: null, volume: 1.1, btcSwings: 'calm', btcDay: 0.004 } as const;
    const breakout: IdeaToTell = {
      signal: 'breakout',
      plan: { ...short.plan, side: 'long', stop: 2900, target: null },
      facts: plain,
      othersOpen: 0,
    };
    expect(ideaWords(breakout)).toMatchObject({
      headline: 'ETH went past its 3-day high',
      what: 'Closed at 2,985.',
      inFavour: [],
      against: [],
      plan: 'Stop 2,900 (2.8% away), no target: the stop follows the price.',
    });
    const btc = { ...breakout, plan: { ...breakout.plan, coin: 'BTC' }, facts: { ...plain, btcDay: 0.05 } };
    expect(ideaWords(btc).inFavour).toEqual([]);
    expect(ideaWords({ ...btc, signal: 'nearest-level' }).headline).toBe('BTC went past its nearest resistance');
  });

  it('writes a result on ten dollars', () => {
    expect([onTenDollars(1.6), onTenDollars(-1.03)]).toEqual(['+$16.00', '−$10.30']);
  });
});
