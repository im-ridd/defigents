import type { MarketSignalKind, MarketSignalView } from '@defigents/api-contract';
import { describe, expect, it } from 'vitest';
import {
  averageText,
  crowdVerdict,
  dominanceMove,
  dominanceText,
  fearGreedLabel,
  fundingGap,
  fundingOn,
  longLiquidatedPercent,
  openInterestPart,
  premiumText,
  sharePercent,
  signalGroups,
  signalLean,
  signalsRightPercent,
  signalText,
  skewText,
  venueName,
} from './market.ts';

const crowd = (topTraders: string | null) => ({
  topTraders,
  binanceAccounts: '0.5',
  bybitAccounts: null,
  okxAccounts: null,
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

describe('signal words', () => {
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
    expect(
      signalText({ kind: 'coinbase-premium', coin: 'BTC', direction: 'down', facts: { premium: '-0.0015' } }),
    ).toBe('BTC: −0.15% on Coinbase, US buyers stepping back');
    expect(signalText({ kind: 'options-skew', coin: 'ETH', direction: 'up', facts: { skew25d: '17.11' } })).toBe(
      'ETH: options price a fall well above a rise (skew +17.1 pts): fear, often near a low',
    );
  });

  it('tells a wave of liquidations, and the part of the longs', () => {
    expect(
      signalText({
        kind: 'long-liquidations',
        coin: 'BTC',
        direction: 'up',
        facts: { liquidatedUsd: '12400000', openInterestShare: '0.0184' },
      }),
    ).toBe('BTC: longs liquidated in a day ($12.4M, 1.8% of open interest): forced selling, often near a low');
    expect(longLiquidatedPercent({ longUsd: '300', shortUsd: '100' })).toBe(75);
    expect(longLiquidatedPercent({ longUsd: '0', shortUsd: '0' })).toBeNull();
  });

  it('writes the Coinbase premium and the options skew', () => {
    expect(premiumText('-0.000402')).toBe('−0.04%');
    expect(premiumText('0.0012')).toBe('+0.12%');
    expect(skewText('-4.25')).toBe('−4.3 pts');
  });

  it("tells bitcoin's share of the market and its longest move", () => {
    const view = { coin: 'BTC', value: '0.54266', dayAgo: '0.5431', weekAgo: null, monthAgo: null, history: [] };
    expect(dominanceText(view.value)).toBe('54.3%');
    expect(dominanceMove(view)).toBe('0.0 pts in 24h');
    expect(dominanceMove({ ...view, dayAgo: '0.5481' })).toBe('−0.5 pts in 24h');
    expect(dominanceMove({ ...view, weekAgo: '0.538' })).toBe('+0.5 pts in 7d');
    expect(dominanceMove({ ...view, dayAgo: null })).toBeNull();
  });
});

describe('signal groups', () => {
  const at = (coin: string, direction: 'up' | 'down', kind: MarketSignalKind = 'trend'): MarketSignalView => ({
    kind,
    coin,
    direction,
    facts: {},
  });

  it('groups the signals by coin, the clearest first', () => {
    const groups = signalGroups([
      at('BTC', 'up', 'extreme-fear'),
      at('BTC', 'down'),
      at('ETH', 'down'),
      at('SOL', 'down', 'crowd-long'),
      at('SOL', 'down', 'funding-high'),
    ]);
    expect(groups.map((g) => [g.coin, g.lean, g.signals.length])).toEqual([
      ['SOL', 'down', 2],
      ['ETH', 'down', 1],
      ['BTC', 'mixed', 2],
    ]);
  });

  it('says which way a coin leans, nothing without signals', () => {
    expect(signalLean([at('X', 'up'), at('X', 'up', 'crowd-short'), at('X', 'down', 'crowd-long')])).toBe('up');
    expect(signalLean([])).toBeUndefined();
  });

  it('counts how often the signals were right, a rule with more results weighing more', () => {
    const rule = (count: number, hitRate: string | null) => {
      const none = { count: 0, hitRate: null, averageReturn: null };
      return {
        kind: 'trend' as const,
        observations: count,
        after1d: { ...none, count, hitRate },
        after3d: none,
        after7d: none,
      };
    };
    expect(signalsRightPercent([rule(300, '0.4'), rule(100, '0.8'), rule(0, null)])).toBe(50);
    expect(signalsRightPercent([rule(99, '0.9')])).toBeNull();
    expect(signalsRightPercent([])).toBeNull();
  });

  it('finds the widest funding gap between two venues, and names the venues', () => {
    const gap = fundingGap([
      { venue: 'lighter', yearly: '0.18' },
      { venue: 'hyperliquid', yearly: '0.11' },
      { venue: 'okx', yearly: '-0.02' },
    ]);
    expect(gap?.high).toBe('lighter');
    expect(gap?.low).toBe('okx');
    expect(gap?.yearly).toBeCloseTo(0.2);
    expect(fundingGap([{ venue: 'okx', yearly: '0.1' }])).toBeUndefined();
    expect(fundingOn({ funding: [{ venue: 'okx', yearly: '0.1' }] }, 'okx')).toBe('0.1');
    expect(fundingOn({ funding: [] }, 'okx')).toBeNull();
    expect(fundingOn(null, 'okx')).toBeNull();
    expect([venueName('dydx'), venueName('new-venue')]).toEqual(['dYdX', 'new-venue']);
    expect(openInterestPart('25', '100')).toBe(25);
    expect(openInterestPart('25', '0')).toBe(0);
  });
});
