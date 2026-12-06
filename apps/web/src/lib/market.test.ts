import { describe, expect, it } from 'vitest';
import { averageText, crowdVerdict, fearGreedLabel, sharePercent } from './market.ts';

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
