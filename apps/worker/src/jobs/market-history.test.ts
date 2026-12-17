import {
  decimal,
  HYPERLIQUID,
  MARKET_CANDLE_MS,
  perpAssetId,
  type AssetId,
  type CandleSource,
  type FundingHistoryProvider,
  type FundingHistoryRequest,
  type FundingRate,
  type MarketCandle,
  type MarketCandleProvider,
  type MarketCandleRequest,
} from '@defigents/core';
import { ManualClock } from '@defigents/providers/testing';
import { describe, expect, it } from 'vitest';
import {
  HISTORY_DAYS,
  refreshFundingHistory,
  refreshMarketCandles,
  type CandleSeriesRef,
  type MarketHistoryDependencies,
  type MarketHistoryStore,
} from './market-history.ts';

const BTC = perpAssetId(HYPERLIQUID, 'BTC');
const DAY = 86_400_000;
const HOUR = 3_600_000;
const NOW = Date.UTC(2026, 11, 17, 14, 7);

/** A source with candles of every interval since `listedAt`, `maxCandles` a request. */
class FakeCandles implements MarketCandleProvider {
  readonly id: string;
  readonly source: CandleSource;
  readonly maxCandles: number;
  readonly asked: MarketCandleRequest[] = [];
  readonly listedAt: number;
  readonly clock: ManualClock;
  readonly markets: readonly AssetId[];
  failing = false;

  constructor(
    source: CandleSource,
    maxCandles: number,
    listedAt: number,
    clock: ManualClock,
    markets: readonly AssetId[] = [BTC],
  ) {
    this.id = `fake-${source}`;
    this.source = source;
    this.maxCandles = maxCandles;
    this.listedAt = listedAt;
    this.clock = clock;
    this.markets = markets;
  }

  supports(market: AssetId): boolean {
    return this.markets.includes(market);
  }

  marketCandles(request: MarketCandleRequest): Promise<readonly MarketCandle[]> {
    this.asked.push(request);
    if (this.failing) return Promise.reject(new Error('source down'));
    const step = MARKET_CANDLE_MS[request.interval];
    const out: MarketCandle[] = [];
    const first = Math.max(request.from.getTime(), Math.ceil(this.listedAt / step) * step);
    for (let t = first; t <= request.to.getTime() && t <= this.clock.now(); t += step) {
      if (out.length === this.maxCandles) break;
      const p = decimal('100');
      out.push({ start: new Date(t), open: p, high: p, low: p, close: p, volume: decimal('1') });
    }
    return Promise.resolve(out);
  }
}

/** A venue that paid funding every hour since `listedAt`. */
class FakeFunding implements FundingHistoryProvider {
  readonly id = 'fake-funding';
  readonly asked: FundingHistoryRequest[] = [];
  readonly venue: string;
  readonly maxHours: number;
  readonly listedAt: number;

  constructor(venue: string, maxHours: number, listedAt: number) {
    this.venue = venue;
    this.maxHours = maxHours;
    this.listedAt = listedAt;
  }

  supports(market: AssetId): boolean {
    return market === BTC;
  }

  fundingHistory(request: FundingHistoryRequest): Promise<readonly FundingRate[]> {
    this.asked.push(request);
    const out: FundingRate[] = [];
    for (let t = Math.max(request.from.getTime(), this.listedAt); t <= request.to.getTime(); t += HOUR) {
      out.push({ at: new Date(t), rate: decimal('0.0000125') });
    }
    return Promise.resolve(out);
  }
}

class MemoryHistory implements MarketHistoryStore {
  readonly candles = new Map<string, Map<number, MarketCandle>>();
  readonly funding = new Map<string, Map<number, string>>();

  #series(series: CandleSeriesRef): Map<number, MarketCandle> {
    const key = `${series.source}|${series.market}|${series.interval}`;
    const found = this.candles.get(key) ?? new Map<number, MarketCandle>();
    this.candles.set(key, found);
    return found;
  }

  starts(source: string, interval: string): number[] {
    return [...(this.candles.get(`${source}|${BTC}|${interval}`)?.keys() ?? [])].sort((a, b) => a - b);
  }

  candleBounds(series: CandleSeriesRef) {
    const starts = [...this.#series(series).keys()];
    if (starts.length === 0) return Promise.resolve(null);
    return Promise.resolve({ first: new Date(Math.min(...starts)), last: new Date(Math.max(...starts)) });
  }

  saveCandles(series: CandleSeriesRef, candles: readonly MarketCandle[]): Promise<number> {
    const stored = this.#series(series);
    for (const c of candles) stored.set(c.start.getTime(), c);
    return Promise.resolve(candles.length);
  }

  hours(venue: string): number[] {
    return [...(this.funding.get(venue)?.keys() ?? [])].sort((a, b) => a - b);
  }

  oldestFunding(venue: string): Promise<Date | null> {
    const hours = this.hours(venue);
    return Promise.resolve(hours.length === 0 ? null : new Date(Math.min(...hours)));
  }

  saveFunding(venue: string, _coin: string, rates: readonly FundingRate[]): Promise<number> {
    const stored = this.funding.get(venue) ?? new Map<number, string>();
    for (const r of rates) stored.set(r.at.getTime(), r.rate);
    this.funding.set(venue, stored);
    return Promise.resolve(rates.length);
  }
}

function setUp(
  candles: (clock: ManualClock) => MarketCandleProvider[],
  funding: FundingHistoryProvider[] = [],
): { deps: MarketHistoryDependencies; store: MemoryHistory; clock: ManualClock } {
  const clock = new ManualClock(NOW);
  const store = new MemoryHistory();
  const deps = { markets: [BTC], candles: candles(clock), funding, store, clock, exhausted: new Set<string>() };
  return { deps, store, clock };
}

/** Every start between two (both included), one step apart. */
const startsBetween = (from: number, to: number, step: number): number[] =>
  Array.from({ length: (to - from) / step + 1 }, (_, i) => from + i * step);

describe('market candles of the strategies (Agents 4-4)', () => {
  it('fills a series from the newest closed candle back to the listing over a few runs, then stops asking', async () => {
    const listedAt = Date.UTC(2026, 0, 1);
    const source = (clock: ManualClock) => new FakeCandles('binance', 1000, listedAt, clock);
    const { deps, store } = setUp((clock) => [source(clock)]);
    const provider = deps.candles[0] as FakeCandles;
    await refreshMarketCandles(deps);
    await refreshMarketCandles(deps);
    const step = MARKET_CANDLE_MS['4h'];
    const lastClosed = Math.floor(NOW / step) * step - step;
    expect(store.starts('binance', '4h')).toEqual(startsBetween(listedAt, lastClosed, step));
    expect(store.starts('binance', '1d')).toEqual(startsBetween(listedAt, Date.UTC(2026, 11, 16), DAY));
    // Both histories are complete (the shorter candles still have pages to go): a run now asks
    // nothing for them, the newest candle is already stored.
    const long = () => provider.asked.filter((r) => r.interval === '4h' || r.interval === '1d').length;
    const asked = long();
    await refreshMarketCandles(deps);
    expect(long() - asked).toBe(0);
  });

  it('keeps short candles only as deep as their history goes, and never stores the open one', async () => {
    const { deps, store, clock } = setUp((c) => [new FakeCandles('hyperliquid', 5000, Date.UTC(2020, 0, 1), c)]);
    for (let run = 0; run < 12; run += 1) await refreshMarketCandles(deps);
    const provider = deps.candles[0] as FakeCandles;
    const floor = Math.floor(NOW / (15 * 60_000)) * 15 * 60_000 - 15 * 60_000 - (HISTORY_DAYS['15m'] ?? 0) * DAY;
    const quarters = store.starts('hyperliquid', '15m');
    expect(quarters[0]).toBe(floor);
    expect(provider.asked.filter((r) => r.interval === '15m').every((r) => r.from.getTime() >= floor)).toBe(true);
    expect(quarters.at(-1)).toBe(Date.UTC(2026, 11, 17, 13, 45));
    // An hour later, the run adds the four quarters closed since.
    clock.advance(HOUR);
    await refreshMarketCandles(deps);
    expect(store.starts('hyperliquid', '15m').at(-1)).toBe(Date.UTC(2026, 11, 17, 14, 45));
  });

  it('reads every source that has the market; one failing leaves the others and fails the job', async () => {
    const { deps, store } = setUp((clock) => [
      new FakeCandles('hyperliquid', 5000, Date.UTC(2025, 0, 1), clock),
      new FakeCandles('binance', 1000, Date.UTC(2019, 8, 1), clock),
    ]);
    (deps.candles[0] as FakeCandles).failing = true;
    await expect(refreshMarketCandles(deps)).rejects.toThrow('source down');
    expect(store.starts('binance', '1d').length).toBeGreaterThan(0);
    expect(store.starts('hyperliquid', '1d')).toEqual([]);
  });

  it('asks nothing for a market a source does not have', async () => {
    const { deps } = setUp((clock) => [new FakeCandles('binance', 1000, 0, clock, [])]);
    expect(await refreshMarketCandles(deps)).toBe(0);
    expect((deps.candles[0] as FakeCandles).asked).toEqual([]);
  });
});

describe('funding history of the strategies (Agents 4-4)', () => {
  it('reads the last week again each run, then back to the first hour the venue paid', async () => {
    const listedAt = Date.UTC(2026, 9, 1);
    const venue = new FakeFunding('hyperliquid', 500, listedAt);
    const { deps, store } = setUp(() => [], [venue]);
    await refreshFundingHistory(deps);
    const lastPaid = Date.UTC(2026, 11, 17, 13);
    expect(store.hours('hyperliquid')).toEqual(startsBetween(listedAt, lastPaid, HOUR));
    // Complete: the next run reads only the last week.
    const asked = venue.asked.length;
    await refreshFundingHistory(deps);
    expect(venue.asked.slice(asked)).toEqual([
      { market: BTC, from: new Date(lastPaid - (7 * 24 - 1) * HOUR), to: new Date(lastPaid) },
    ]);
  });
});
