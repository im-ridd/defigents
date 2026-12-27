import { decimalFromNumber, type MarketCandle } from '@defigents/core';
import { describe, expect, it } from 'vitest';
import { viewCoins, type CoinView } from './conditions.ts';

const DAY = 86_400_000;
const TODAY = Date.UTC(2027, 0, 11);
const NONE: ReadonlySet<string> = new Set();

/** Daily candles at some closes, the last one yesterday, each a little around its close. */
const candles = (closes: readonly number[], volume = 1000, end = TODAY): MarketCandle[] =>
  closes.map((close, i) => ({
    start: new Date(end - (closes.length - i) * DAY),
    open: decimalFromNumber(close),
    high: decimalFromNumber(close + 1),
    low: decimalFromNumber(close - 1),
    close: decimalFromNumber(close),
    volume: decimalFromNumber(volume),
  }));
const straight = (days: number, from: number, step: number): number[] =>
  Array.from({ length: days }, (_, i) => from + i * step);
const view = (closes: readonly number[]): CoinView | undefined =>
  viewCoins(new Map([['A', candles(closes)]]), TODAY, NONE)[0];

describe('the five conditions', () => {
  it('are all met by a coin that rises for months, with the lines where they are drawn', () => {
    // 100 days up by one: yesterday closed at 199, over highs and lows that go from 98 to 200.
    const up = view(straight(100, 100, 1));
    expect(up).toMatchObject({ coin: 'A', listed: true, side: 'long', missing: [], close: 199 });
    // The last 26 days went from 173 to 200, the range of every day is two.
    expect(up?.kijun).toBe(186.5);
    expect(up?.range).toBeCloseTo(2);
  });

  it('are the mirror for a coin that falls', () => {
    expect(view(straight(100, 300, -1))).toMatchObject({ side: 'short', missing: [], close: 201, kijun: 213.5 });
  });

  it('are counted since the first day they were all met', () => {
    // Flat for long, then up: the last condition to come is counted as day one.
    const flat = straight(100, 100, 0);
    const rise = straight(40, 101, 1);
    const all = rise.map((_, i) => view([...flat, ...rise.slice(0, i + 1)]));
    const first = all.findIndex((v) => v?.missing.length === 0);
    expect(first).toBeGreaterThanOrEqual(0);
    expect(all.slice(first, first + 3).map((v) => v?.since)).toEqual([1, 2, 3]);
    expect(all.slice(0, first).every((v) => v?.since === 0)).toBe(true);
  });

  it('name the one that is missing', () => {
    // A long rise, then one day that ends under the middle of the last 26, still over the cloud drawn before.
    const closes = [...straight(100, 100, 1), 185];
    expect(view(closes)).toMatchObject({ side: 'long', missing: ['kijun'], since: 0 });
  });

  it('need the price over the high of 26 days before, not only over its close', () => {
    const closes = straight(100, 100, 1);
    const days = candles(closes).map((c, i) => (i === 73 ? { ...c, high: decimalFromNumber(500) } : c));
    const [spiked] = viewCoins(new Map([['A', days]]), TODAY, NONE);
    expect(spiked?.missing).toContain('chikou');
  });

  it('do not look at the day that is still going on', () => {
    const closes = straight(100, 100, 1);
    const [today] = candles([1], 1000, TODAY + DAY);
    const [seen] = viewCoins(new Map([['A', [...candles(closes), today!]]]), TODAY, NONE);
    expect(seen).toEqual(view(closes));
  });
});

describe('the coins looked at', () => {
  const rising = straight(100, 100, 1);

  it('are the thirty most traded, and the ones that are held', () => {
    const market = new Map(
      Array.from({ length: 33 }, (_, i) => [`C${String(i).padStart(2, '0')}`, candles(rising, 1000 - i)] as const),
    );
    const views = viewCoins(market, TODAY, new Set(['C31']));
    expect(views).toHaveLength(31);
    expect(views.filter((v) => v.listed).map((v) => v.coin)).toEqual([...market.keys()].slice(0, 30));
    expect(views.at(-1)).toMatchObject({ coin: 'C31', listed: false });
  });

  it('are not judged without eighty days, though they take their place, nor without the last one', () => {
    const judged = (days: MarketCandle[]) => viewCoins(new Map([['A', days]]), TODAY, NONE).length;
    expect(judged(candles(rising.slice(-79)))).toBe(0);
    expect(judged(candles(rising.slice(-80)))).toBe(1);
    expect(judged(candles(rising, 1000, TODAY - DAY))).toBe(0);
    expect(judged(candles(rising, 0))).toBe(0);
  });

  it('are ordered by their volume in the days before the one judged', () => {
    const crowded = candles(rising, 10).map((c, i) => (i === 99 ? { ...c, volume: decimalFromNumber(1e9) } : c));
    const views = viewCoins(
      new Map([
        ['LATE', crowded],
        ['A', candles(rising)],
      ]),
      TODAY,
      NONE,
    );
    expect(views.map((v) => v.coin)).toEqual(['A', 'LATE']);
  });
});
