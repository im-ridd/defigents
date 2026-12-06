import { describe, expect, it } from 'vitest';
import { averageText, briefLines, crowdVerdict, fearGreedLabel, sharePercent, signalText } from './market.ts';

const crowd = (topTraders: string | null) => ({
  topTraders,
  binanceAccounts: '0.5',
  bybitAccounts: null,
  takerBuySell: null,
});
const smart = (longs: number, shorts: number, longShare: string) => ({ longs, shorts, longShare, netUsd: '0' });

describe('market words', () => {
  it('names the Fear & Greed bands as alternative.me does', () => {
    expect(['8', '30', '50', '70', '90'].map(fearGreedLabel)).toEqual([
      'Extreme fear',
      'Fear',
      'Neutral',
      'Greed',
      'Extreme greed',
    ]);
  });

  it('says how far the price is from its average', () => {
    expect(averageText('-0.374')).toBe('37% below its 200-day average');
    expect(averageText('0.05')).toBe('5% above its 200-day average');
    expect(sharePercent('0.7425')).toBeCloseTo(74.25);
  });

  it('compares the best traders with the crowd, only with enough of them', () => {
    expect(crowdVerdict({ crowd: crowd('0.77'), smartMoney: smart(1, 3, '0.25') })?.text).toBe(
      'The crowd is long, the best traders short',
    );
    expect(crowdVerdict({ crowd: crowd('0.3'), smartMoney: smart(6, 1, '0.857') })?.text).toBe(
      'The crowd is short, the best traders long',
    );
    expect(crowdVerdict({ crowd: crowd('0.55'), smartMoney: smart(3, 2, '0.6') })?.tone).toBe('neutral');
    // The widest measure stands in for Binance's top traders.
    expect(crowdVerdict({ crowd: crowd(null), smartMoney: smart(9, 1, '0.9') })?.text).toBe(
      'The best traders are more long than the crowd',
    );
    expect(crowdVerdict({ crowd: crowd('0.8'), smartMoney: smart(1, 1, '0.5') })).toBeUndefined();
    expect(crowdVerdict({ crowd: null, smartMoney: smart(5, 5, '0.5') })).toBeUndefined();
  });
});

describe('signal and brief words', () => {
  it('tells each signal with its figures', () => {
    expect(
      signalText({
        kind: 'smart-vs-crowd',
        coin: 'BTC',
        direction: 'down',
        facts: { smartLongShare: '0.25', crowdLongShare: '0.771' },
      }),
    ).toBe('BTC: the best traders lean short (25% long), the crowd long (77%)');
    expect(signalText({ kind: 'funding-low', coin: 'STRK', direction: 'up', facts: { fundingYearly: '-1.32' } })).toBe(
      'STRK: shorts pay 132% a year to stay short',
    );
    expect(
      signalText({
        kind: 'new-shorts',
        coin: 'SOL',
        direction: 'down',
        facts: { change24h: '-0.051', openInterestChange24h: '0.1' },
      }),
    ).toBe('SOL: price −5% with open interest +10%: new money going short');
    expect(signalText({ kind: 'trend', coin: 'ETH', direction: 'down', facts: {} })).toBe('ETH is in a downtrend');
  });

  it('sums up the day in a few sentences, leaving out what is missing', () => {
    expect(
      briefLines({
        regimes: [
          { coin: 'BTC', regime: 'bear', return30d: '-0.4', sma200Distance: '-0.37' },
          { coin: 'ETH', regime: 'range', return30d: '0', sma200Distance: '0' },
        ],
        fearGreed: { value: '8', weekAgo: null, monthAgo: null, history: [] },
        stablecoins: { valueUsd: '279000000000', change7d: '-0.0096', change30d: '-0.0447' },
        volatility: [{ coin: 'BTC', value: '92.11', dayAgo: null }],
        fed: { meeting: '2026-12-09', outcomes: [{ outcome: '25 bps increase', probability: '0.97' }] },
      }),
    ).toEqual([
      'Trend: BTC downtrend, ETH sideways; mood: extreme fear (8).',
      'Money is leaving: stablecoins −4% in 30 days.',
      'Watch: options expect big moves (BTC 92% a year); the Fed on Dec 9: 25 bps increase at 97%.',
    ]);
    expect(briefLines({ regimes: [], fearGreed: null, stablecoins: null, volatility: [], fed: null })).toEqual([]);
  });
});
