import { decimal, type FundingRate, type MarketCandle } from '@defigents/core';
import { describe, expect, it } from 'vitest';
import { mondayOf } from './config.ts';
import { candleDays, profileOf, rankCoins, signalHours, signalOf, type ScoredCoin } from './ranking.ts';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const MONDAY = Date.UTC(2026, 11, 28);

/** A daily candle `ago` days before the Monday; ten million dollars traded unless told otherwise. */
const candle = (ago: number, close: number, usd = 10_000_000): MarketCandle => {
  const price = decimal(close.toFixed(6));
  return {
    start: new Date(MONDAY - ago * DAY),
    open: price,
    high: price,
    low: price,
    close: price,
    volume: decimal((usd / close).toFixed(6)),
  };
};
/** Closes that go up and down by 2%, for `days` days up to the Sunday. */
const swinging = (days: number, usd?: number): MarketCandle[] =>
  Array.from({ length: days }, (_, i) => candle(days - i, i % 2 === 0 ? 100 : 102, usd));

describe('the days of a basket', () => {
  it('finds the Monday of a week, at midnight UTC', () => {
    expect(new Date(mondayOf(MONDAY)).toISOString()).toBe('2026-12-28T00:00:00.000Z');
    expect(mondayOf(MONDAY + 7 * DAY - 1)).toBe(MONDAY);
    expect(mondayOf(MONDAY - 1)).toBe(MONDAY - 7 * DAY);
  });

  it('asks for three months of candles and seven days of funding, up to that midnight', () => {
    expect(candleDays(MONDAY)).toEqual({ from: new Date(MONDAY - 90 * DAY), to: new Date(MONDAY - DAY) });
    expect(signalHours(MONDAY)).toEqual({ from: new Date(MONDAY - 7 * DAY), to: new Date(MONDAY - HOUR) });
  });
});

describe('what the candles say of a coin', () => {
  it('measures its volume and its volatility on the last thirty days', () => {
    const profile = profileOf('SOL', swinging(90), MONDAY);
    expect(profile?.volume).toBeCloseTo(10_000_000, 0);
    // Fifteen returns of +2% and fifteen of -1.96%.
    expect(profile?.volatility).toBeCloseTo(0.02014, 5);
  });

  it('leaves out a coin listed for less than sixty days', () => {
    expect(profileOf('NEW', swinging(59), MONDAY)).toBeUndefined();
    expect(profileOf('OLD', swinging(60), MONDAY)).toBeDefined();
  });

  it('leaves out a coin that did not trade on the last day', () => {
    expect(profileOf('GONE', swinging(90).slice(0, -1), MONDAY)).toBeUndefined();
    expect(profileOf('STILL', [...swinging(90).slice(0, -1), candle(1, 100, 0)], MONDAY)).toBeUndefined();
  });

  it('judges the volume on the median day, one without trades counting as zero', () => {
    const quiet = swinging(90, 1_000_000).map((c, i) => (i % 10 === 0 ? candle(90 - i, 100, 900_000_000) : c));
    expect(profileOf('SPIKES', quiet, MONDAY)).toBeUndefined();
    const holes = (count: number) => swinging(90).filter((_, i) => i < 62 || i >= 62 + count);
    expect(profileOf('HOLES', holes(5), MONDAY)?.volume).toBeCloseTo(10_000_000, 0);
    // With seven days missing only 22 of the thirty returns are known.
    expect(profileOf('HOLES', holes(7), MONDAY)).toBeUndefined();
  });

  it('leaves out what is pegged to a price', () => {
    const pegged = swinging(90).map((_, i) => candle(90 - i, i % 2 === 0 ? 1 : 1.001));
    expect(profileOf('USDX', pegged, MONDAY)).toBeUndefined();
  });
});

describe('the funding of the week on Binance', () => {
  const rates = (hours: number, last = 1): FundingRate[] =>
    Array.from({ length: hours }, (_, i) => ({
      at: new Date(MONDAY - (hours + last - 1 - i) * HOUR),
      rate: decimal('0.0000125'),
    }));

  it('adds up its hours, and only those', () => {
    expect(signalOf(rates(168), MONDAY)).toEqual({ funding: '0.0021', late: false });
    expect(signalOf(rates(180), MONDAY)).toEqual({ funding: '0.0021', late: false });
  });

  it('has nothing for a coin that Binance does not list, listed later or closed', () => {
    const nothing = { funding: undefined, late: false };
    expect(signalOf([], MONDAY)).toEqual(nothing);
    expect(signalOf(rates(160), MONDAY)).toEqual(nothing);
    expect(signalOf(rates(168 - 9, 10), MONDAY)).toEqual(nothing);
  });

  it('waits for the last settlement when only that is missing', () => {
    const late = { funding: undefined, late: true };
    expect(signalOf(rates(160, 9), MONDAY)).toEqual(late);
    expect(signalOf(rates(167, 2), MONDAY)).toEqual(late);
  });
});

describe('the ranking', () => {
  const coin = (name: string, funding: string, volatility = 0.05): ScoredCoin => ({
    coin: name,
    funding: decimal(funding),
    volatility,
    volume: 10_000_000,
  });

  it('holds long the lowest third and short the highest one, rounded down', () => {
    const coins = ['0.004', '-0.002', '0.001', '0.003', '0', '0.002', '0.005', '0.006'].map((f, i) =>
      coin(`C${String(i)}`, f),
    );
    const ranked = rankCoins(coins);
    expect(ranked.map((c) => c.side)).toEqual(['long', 'long', null, null, null, null, 'short', 'short']);
    expect(ranked.filter((c) => c.side === 'long').map((c) => c.coin)).toEqual(['C1', 'C4']);
    expect(ranked.filter((c) => c.side === 'short').map((c) => c.coin)).toEqual(['C6', 'C7']);
    expect(ranked.map((c) => c.weight)).toEqual([0.2, 0.2, 0, 0, 0, 0, 0.2, 0.2]);
  });

  it('gives a coin less money the more its price moves, 40% on each side in all', () => {
    const ranked = rankCoins([
      coin('A', '-0.001', 0.03),
      coin('B', '-0.002', 0.06),
      coin('C', '0'),
      coin('D', '0'),
      coin('E', '0.001', 0.04),
      coin('F', '0.002', 0.04),
    ]);
    const weights = Object.fromEntries(ranked.map((c) => [c.coin, c.weight]));
    expect(weights.A).toBeCloseTo(0.4 * (2 / 3));
    expect(weights.B).toBeCloseTo(0.4 / 3);
    expect(weights).toMatchObject({ C: 0, D: 0, E: 0.2, F: 0.2 });
  });

  it('decides between coins with the same funding by their volume, as they come', () => {
    const same = ['A', 'B', 'C', 'D', 'E', 'F'].map((name) => coin(name, '0.0021'));
    expect(rankCoins(same).map((c) => `${c.coin} ${String(c.side)}`)).toEqual([
      'A long',
      'B long',
      'C null',
      'D null',
      'E short',
      'F short',
    ]);
  });
});
