import {
  decimal,
  HYPERLIQUID,
  MARKET_CANDLE_MS,
  perpAssetId,
  type MarketCandleInterval,
  type MarketCandleProvider,
  type MarketCandleRequest,
} from '@defigents/core';
import { readingsAt, type BacktestCandle } from '@defigents/strategies';
import { describe, expect, it } from 'vitest';
import { BotMarketData, type MissingCandles } from '../src/bots/market-data.ts';

const BTC = perpAssetId(HYPERLIQUID, 'BTC');
const HOUR = 3_600_000;
const T0 = Date.UTC(2026, 11, 23);
/** Bars two strategies ask of the same series for their warm-up. */
const SHORT = 100;
const LONG = 300;

function candle(start: number): BacktestCandle {
  const p = decimal('100');
  return { start: new Date(start), open: p, high: p, low: p, close: p, volume: decimal('1'), source: 'hyperliquid' };
}

function candlesOf(interval: MarketCandleInterval, from: Date, to: Date): BacktestCandle[] {
  const step = MARKET_CANDLE_MS[interval];
  const out: BacktestCandle[] = [];
  // A short daily history is enough: these tests follow the hourly series.
  const first = Math.max(Math.ceil(from.getTime() / step) * step, T0 - 1000 * HOUR);
  for (let t = first; t <= to.getTime(); t += step) out.push(candle(t));
  return out;
}

/** The stored history up to `storedTo` (the worker is a candle behind), the venue up to now. */
function hourly(options: { readonly storedTo: number; readonly now: number; readonly lost?: number }) {
  const world = { ...options, gaps: [] as MissingCandles[], beforeHistory: () => Promise.resolve() };
  const venue: MarketCandleProvider = {
    id: 'fake-candles',
    source: 'hyperliquid',
    maxCandles: 5000,
    supports: () => true,
    marketCandles: ({ interval, from, to }: MarketCandleRequest) =>
      Promise.resolve(candlesOf(interval, from, to).filter((c) => c.start.getTime() !== world.lost)),
  };
  const data = new BotMarketData({
    history: {
      candles: async (_market, interval, from, to) => {
        const stored = candlesOf(interval, from, new Date(Math.min(to.getTime(), world.storedTo)));
        await world.beforeHistory();
        return stored;
      },
    },
    venue,
    funding: [],
    now: () => world.now,
    onMissing: (missing) => world.gaps.push(missing),
  });
  const newest = (count: number): number[] =>
    data
      .candlesAfter(BTC, '1h', null)
      .slice(-count)
      .map((c) => (c.start.getTime() - T0) / HOUR);
  return { world, data, newest };
}

describe('the market data the bots share (Agents 4-6)', () => {
  it('keeps a candle already read when a longer warm-up reloads the series from a history still behind', async () => {
    // The engine starts at 11:00:17: the 10:00 candle closed, the stored history ends at 09:00.
    const { world, data, newest } = hourly({ storedTo: T0 + 9 * HOUR, now: T0 + 11 * HOUR + 17_000 });
    await data.follow(BTC, '1h', SHORT);
    expect(newest(2)).toEqual([9, 10]);
    await data.follow(BTC, '1h', LONG);
    expect(newest(3)).toEqual([8, 9, 10]);
    expect(data.candlesAfter(BTC, '1h', null).length).toBeGreaterThan(LONG);

    world.now = T0 + 12 * HOUR + 5000;
    await data.poll();
    expect(newest(3)).toEqual([9, 10, 11]);
    expect(world.gaps).toEqual([]);
  });

  it('keeps a candle that closes while the longer history is being read', async () => {
    const { world, data, newest } = hourly({ storedTo: T0 + 9 * HOUR, now: T0 + 10 * HOUR + 59 * 60_000 });
    await data.follow(BTC, '1h', SHORT);
    expect(newest(1)).toEqual([9]);
    world.beforeHistory = async () => {
      world.now = T0 + 11 * HOUR + 5000;
      await data.poll();
    };
    await data.follow(BTC, '1h', LONG);
    expect(newest(3)).toEqual([8, 9, 10]);
    expect(world.gaps).toEqual([]);
  });

  it('tells which candles a series misses', async () => {
    const { world, data, newest } = hourly({
      storedTo: T0 + 9 * HOUR,
      now: T0 + 12 * HOUR + 5000,
      lost: T0 + 10 * HOUR,
    });
    await data.follow(BTC, '1h', SHORT);
    expect(newest(2)).toEqual([9, 11]);
    expect(world.gaps).toEqual([{ market: BTC, interval: '1h', count: 1, first: new Date(T0 + 10 * HOUR) }]);
  });

  it('knows whether Bitcoin is calm, whatever the market, and reads it again when a day closes', async () => {
    const DAY = 24 * HOUR;
    const DAYS = 600;
    // Smaller and smaller moves, then a day of 30%: the one that closes while the engine runs.
    const closes = new Map<number, string>();
    let price = 1000;
    for (let i = DAYS; i >= 0; i -= 1) {
      const small = (0.01 + i * 1e-5) * (i % 2 === 0 ? 1 : -1);
      price *= 1 + (i === 0 ? 0.3 : small);
      closes.set(T0 - i * DAY, price.toFixed(4));
    }
    const world = { now: T0 + 23 * HOUR };
    const daily = (from: Date, to: Date): BacktestCandle[] =>
      [...closes.keys()]
        .filter((t) => t >= from.getTime() && t <= to.getTime())
        .map((t) => ({ ...candle(t), close: decimal(closes.get(t) ?? '100') }));
    const candles = (interval: MarketCandleInterval, from: Date, to: Date): Promise<BacktestCandle[]> =>
      Promise.resolve(interval === '1d' ? daily(from, to) : candlesOf(interval, from, to));
    const data = new BotMarketData({
      history: { candles: (_market, interval, from, to) => candles(interval, from, to) },
      venue: {
        id: 'fake-candles',
        source: 'hyperliquid',
        maxCandles: 5000,
        supports: () => true,
        marketCandles: ({ interval, from, to }) => candles(interval, from, to),
      },
      funding: [],
      now: () => world.now,
    });
    const ETH = perpAssetId(HYPERLIQUID, 'ETH');
    await data.follow(ETH, '1h', SHORT);
    expect(readingsAt(data.daily(ETH), world.now).btcSwings).toBe('calm');
    world.now = T0 + DAY + 5000;
    await data.poll();
    expect(readingsAt(data.daily(ETH), T0 + DAY).btcSwings).toBe('agitated');
    expect(readingsAt(data.daily(ETH), T0 + DAY - 1).btcSwings).toBe('calm');
  });
});
