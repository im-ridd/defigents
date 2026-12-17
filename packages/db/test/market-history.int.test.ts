import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DatabaseHandle } from '../src/client.ts';
import {
  fundingHistory,
  marketCandleBounds,
  marketCandleHistory,
  oldestMarketMetric,
  recordMarketCandles,
  type MarketCandleRecord,
} from '../src/market-history.ts';
import { recordMarketMetrics } from '../src/reference-data.ts';
import { marketCandles } from '../src/schema/index.ts';
import { appDatabase, expectDbRefusal } from './helpers.ts';

const INSUFFICIENT_PRIVILEGE = '42501';
const INVALID_PARAMETER = '22023';
const HOUR = 3_600_000;
const FOUR_HOURS = 4 * HOUR;

let handle: DatabaseHandle;

beforeAll(() => {
  handle = appDatabase();
});

afterAll(async () => {
  await handle.close();
});

/** A market of its own for each test: the table is global and the tests share it. */
const newMarket = (): string => `venue:hyperliquid/perp:T${randomUUID().slice(0, 8).toUpperCase()}`;

function candle(start: number, close = '101', overrides: Partial<MarketCandleRecord> = {}): MarketCandleRecord {
  return { start: new Date(start), open: '100', high: '110', low: '90', close, volume: '12.5', ...overrides };
}

/** The start of the 4-hour candle `back` candles before the open one. */
function fourHourStart(back: number): number {
  return Math.floor(Date.now() / FOUR_HOURS) * FOUR_HOURS - back * FOUR_HOURS;
}

describe('market candles (Agents 4-4)', () => {
  it('keeps only closed candles that start on their interval and hold together', async () => {
    const market = newMarket();
    const series = { market, interval: '4h', source: 'hyperliquid' };
    const written = await recordMarketCandles(handle.db, series, [
      candle(fourHourStart(2)),
      candle(fourHourStart(1)),
      // Still open, off its interval, low above the close, negative volume: left out.
      candle(fourHourStart(0)),
      candle(fourHourStart(3) + HOUR),
      candle(fourHourStart(4), '80'),
      candle(fourHourStart(5), '101', { volume: '-1' }),
    ]);
    expect(written).toBe(2);
    expect(await marketCandleBounds(handle.db, series)).toEqual({
      first: new Date(fourHourStart(2)),
      last: new Date(fourHourStart(1)),
    });
    expect(await marketCandleBounds(handle.db, { ...series, source: 'binance' })).toBeNull();
  });

  it('replaces a candle written again', async () => {
    const market = newMarket();
    const series = { market, interval: '1h', source: 'binance' };
    const start = Math.floor(Date.now() / HOUR) * HOUR - 3 * HOUR;
    await recordMarketCandles(handle.db, series, [candle(start, '101')]);
    await recordMarketCandles(handle.db, series, [candle(start, '105', { volume: '20' })]);
    const rows = await marketCandleHistory(handle.db, market, '1h', new Date(start), new Date(start));
    expect(rows).toEqual([
      { start: new Date(start), open: '100', high: '110', low: '90', close: '105', volume: '20', source: 'binance' },
    ]);
  });

  it("reads a history with the venue's own candles first and Binance's before them", async () => {
    const market = newMarket();
    const day = 86_400_000;
    const today = Math.floor(Date.now() / day) * day;
    const days = (from: number, to: number, close: string): MarketCandleRecord[] =>
      Array.from({ length: to - from + 1 }, (_, i) => candle(today - (to - i) * day, close));
    await recordMarketCandles(handle.db, { market, interval: '1d', source: 'binance' }, days(1, 10, '101'));
    await recordMarketCandles(handle.db, { market, interval: '1d', source: 'hyperliquid' }, days(1, 4, '102'));
    const rows = await marketCandleHistory(handle.db, market, '1d', new Date(today - 10 * day), new Date(today));
    expect(rows.map((r) => [r.source, r.close])).toEqual([
      ...Array.from({ length: 6 }, () => ['binance', '101']),
      ...Array.from({ length: 4 }, () => ['hyperliquid', '102']),
    ]);
    expect(rows[0]?.start).toEqual(new Date(today - 10 * day));
  });

  it('refuses a malformed series, and any direct write by the application role', async () => {
    const market = newMarket();
    await expectDbRefusal(
      recordMarketCandles(handle.db, { market, interval: '2h', source: 'hyperliquid' }, [candle(fourHourStart(2))]),
      /invalid candle series/,
      INVALID_PARAMETER,
    );
    await expectDbRefusal(
      recordMarketCandles(handle.db, { market, interval: '4h', source: 'kraken' }, [candle(fourHourStart(2))]),
      /invalid candle series/,
      INVALID_PARAMETER,
    );
    await expectDbRefusal(
      handle.db.insert(marketCandles).values({
        market,
        interval: '4h',
        source: 'hyperliquid',
        startAt: new Date(fourHourStart(2)),
        open: '1',
        high: '1',
        low: '1',
        close: '1',
        volume: '1',
      }),
      /permission denied/,
      INSUFFICIENT_PRIVILEGE,
    );
  });

  it('finds the oldest hour of a market series', async () => {
    const subject = `T${randomUUID().slice(0, 8).toUpperCase()}`;
    const series = { venue: 'hyperliquid', metric: 'funding', subject };
    expect(await oldestMarketMetric(handle.db, series)).toBeNull();
    const hour = Math.floor(Date.now() / HOUR) * HOUR;
    await recordMarketMetrics(handle.db, [
      { ...series, value: '0.0000125', at: new Date(hour - 5 * HOUR) },
      { ...series, value: '0.00001', at: new Date(hour - 2 * HOUR) },
    ]);
    expect(await oldestMarketMetric(handle.db, series)).toEqual(new Date(hour - 5 * HOUR));
  });

  it("reads a coin's funding hour by hour, the venue's own rate first and Binance's before it", async () => {
    const coin = `T${randomUUID().slice(0, 8).toUpperCase()}`;
    const hour = Math.floor(Date.now() / HOUR) * HOUR;
    const at = (back: number) => new Date(hour - back * HOUR);
    await recordMarketMetrics(handle.db, [
      { venue: 'binance', metric: 'funding', subject: coin, value: '0.00002', at: at(4) },
      { venue: 'binance', metric: 'funding', subject: coin, value: '0.00002', at: at(3) },
      { venue: 'hyperliquid', metric: 'funding', subject: coin, value: '0.0000125', at: at(3) },
      { venue: 'hyperliquid', metric: 'funding', subject: coin, value: '0.00001', at: at(2) },
      // Another venue's series is not the market's.
      { venue: 'okx', metric: 'funding', subject: coin, value: '0.5', at: at(1) },
    ]);
    expect(await fundingHistory(handle.db, coin, at(5), at(1))).toEqual([
      { at: at(4), rate: '0.00002', venue: 'binance' },
      { at: at(3), rate: '0.0000125', venue: 'hyperliquid' },
      { at: at(2), rate: '0.00001', venue: 'hyperliquid' },
    ]);
  });
});
