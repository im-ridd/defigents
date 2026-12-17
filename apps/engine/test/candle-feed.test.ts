import {
  decimal,
  HYPERLIQUID,
  perpAssetId,
  type MarketCandle,
  type MarketCandleProvider,
  type MarketCandleRequest,
} from '@defigents/core';
import { describe, expect, it } from 'vitest';
import { CandleFeed, type FeedSeries } from '../src/candle-feed.ts';

const BTC = perpAssetId(HYPERLIQUID, 'BTC');
const HOUR = 3_600_000;
const FOUR_HOURS = 4 * HOUR;
const T0 = Date.UTC(2026, 11, 17, 8);
const SERIES: FeedSeries = { market: BTC, interval: '4h' };

/** A venue with a candle every interval up to now (the open one included), `lateMs` slow to close one. */
class FakeVenue implements MarketCandleProvider {
  readonly id = 'fake-venue';
  readonly source = 'hyperliquid';
  readonly maxCandles: number;
  readonly asked: MarketCandleRequest[] = [];
  now: number;
  lateMs = 0;
  failing = false;

  constructor(now: number, maxCandles = 5000) {
    this.now = now;
    this.maxCandles = maxCandles;
  }

  supports(): boolean {
    return true;
  }

  marketCandles(request: MarketCandleRequest): Promise<readonly MarketCandle[]> {
    this.asked.push(request);
    if (this.failing) return Promise.reject(new Error('venue down'));
    const step = FOUR_HOURS;
    const out: MarketCandle[] = [];
    // A candle is there once it started; a late venue does not show the newest one yet.
    for (let t = request.from.getTime(); t <= request.to.getTime() && t <= this.now - this.lateMs; t += step) {
      const p = decimal(String(100 + t / step - T0 / step));
      out.push({ start: new Date(t), open: p, high: p, low: p, close: p, volume: decimal('1') });
    }
    return Promise.resolve(out.slice(0, this.maxCandles));
  }
}

function feed(venue: FakeVenue, errors: unknown[] = []): CandleFeed {
  return new CandleFeed({ source: venue, now: () => venue.now, onError: (_s, e) => errors.push(e) });
}

const starts = (candles: readonly MarketCandle[]): string[] => candles.map((c) => c.start.toISOString());

describe('candle feed of the bots (Agents 4-4)', () => {
  it('reads the closed candle right after its close, not before', async () => {
    const venue = new FakeVenue(T0 + FOUR_HOURS + 1000);
    const candles = feed(venue);
    // The bot has the 04:00 candle; the 08:00 one closes at 12:00.
    candles.watch(SERIES, new Date(T0 - FOUR_HOURS));
    expect(candles.nextDue()).toBe(T0 + FOUR_HOURS + 1500);
    expect(await candles.poll()).toEqual([]);
    expect(venue.asked).toEqual([]);
    venue.now = T0 + FOUR_HOURS + 1500;
    const [closed] = await candles.poll();
    expect(starts(closed?.candles ?? [])).toEqual([new Date(T0).toISOString()]);
    expect(candles.nextDue()).toBe(T0 + 2 * FOUR_HOURS + 1500);
  });

  it('brings every candle missed after a gap, oldest first, a page at a time', async () => {
    const venue = new FakeVenue(T0 + 3 * FOUR_HOURS + 2000, 2);
    const candles = feed(venue);
    candles.watch(SERIES, new Date(T0 - FOUR_HOURS));
    const first = await candles.poll();
    expect(starts(first[0]?.candles ?? [])).toEqual([T0, T0 + FOUR_HOURS].map((t) => new Date(t).toISOString()));
    // The rest is due now: the next poll brings it.
    expect(candles.nextDue()).toBeLessThanOrEqual(venue.now);
    const second = await candles.poll();
    expect(starts(second[0]?.candles ?? [])).toEqual([new Date(T0 + 2 * FOUR_HOURS).toISOString()]);
  });

  it('asks again shortly when the venue has not closed the candle yet, or fails', async () => {
    const venue = new FakeVenue(T0 + FOUR_HOURS + 1500);
    venue.lateMs = FOUR_HOURS + 2000;
    const errors: unknown[] = [];
    const candles = feed(venue, errors);
    candles.watch(SERIES, new Date(T0 - FOUR_HOURS));
    expect(await candles.poll()).toEqual([]);
    expect(candles.nextDue()).toBe(venue.now + 5000);
    venue.now += 5000;
    venue.failing = true;
    expect(await candles.poll()).toEqual([]);
    expect(errors).toHaveLength(1);
    venue.now += 5000;
    venue.failing = false;
    venue.lateMs = 0;
    expect(starts((await candles.poll())[0]?.candles ?? [])).toEqual([new Date(T0).toISOString()]);
  });

  it('only moves forward when a series is watched again, and forgets one unwatched', () => {
    const venue = new FakeVenue(T0);
    const candles = feed(venue);
    candles.watch(SERIES, new Date(T0 - FOUR_HOURS));
    candles.watch(SERIES, new Date(T0 - 3 * FOUR_HOURS));
    expect(candles.nextDue()).toBe(T0 + FOUR_HOURS + 1500);
    candles.unwatch(SERIES);
    expect(candles.nextDue()).toBeNull();
  });
});
