import {
  MARKET_CANDLE_MS,
  regimeSeries,
  type AssetId,
  type DailyClose,
  type DecimalString,
  type FundingHistoryProvider,
  type MarketCandleInterval,
  type MarketCandleProvider,
  type RegimePoint,
} from '@defigents/core';
import { BtcSwings, signalMarket, type BacktestCandle, type DailyReadings } from '@defigents/strategies';
import { CandleFeed, type FeedSeries } from '../candle-feed.ts';

/**
 * The market data of the bots (Agents 4-6), shared by every bot of the engine: the closed candles
 * of each market and timeframe a bot follows (the stored history for the warm-up, then the venue's
 * candles as they close, through the candle feed), the daily candles for the regime and Bitcoin's swings, and the
 * funding rates each venue paid. The candles are those of the signals, the same whatever venue the bot
 * trades on (ADR 0054).
 */

const HOUR = 3_600_000;
/** Daily candles from the start of every history: Bitcoin's swings need three years and more. */
const HISTORY_START = Date.UTC(2017, 0, 1);
/** Candles read before the warm-up, for the gaps a history may have. */
const MARGIN_BARS = 50;
/** A series keeps at most this many candles beyond what its bots need. */
const KEEP_EXTRA = 200;
/** Funding is asked again at most this often for one market. */
const FUNDING_EVERY_MS = 60_000;
/** Hours of funding read at most at once. */
const FUNDING_HOURS = 48;

export interface CandleHistory {
  /** Stored candles of a market between two starts (both included), oldest first. */
  candles(market: AssetId, interval: MarketCandleInterval, from: Date, to: Date): Promise<BacktestCandle[]>;
}

/** Candles that should be in a series and are not: how many, and the start of the first. */
export interface MissingCandles extends FeedSeries {
  readonly count: number;
  readonly first: Date;
}

export interface MarketDataOptions {
  readonly history: CandleHistory;
  /** The venue's candles: what closed since the stored history. */
  readonly venue: MarketCandleProvider;
  /** The funding of every venue bots trade on. */
  readonly funding: readonly FundingHistoryProvider[];
  readonly now: () => number;
  readonly onError?: (what: string, error: unknown) => void;
  /** A series has a hole: its indicators go on without those candles. */
  readonly onMissing?: (missing: MissingCandles) => void;
}

interface Series {
  candles: BacktestCandle[];
  keep: number;
}

interface FundingCache {
  readonly rates: Map<number, DecimalString>;
  readAt: number;
}

const keyOf = (market: AssetId, interval: MarketCandleInterval): string => `${market}|${interval}`;

export class BotMarketData {
  readonly #options: MarketDataOptions;
  readonly #feed: CandleFeed;
  readonly #series = new Map<string, Series>();
  readonly #loading = new Map<string, Promise<void>>();
  readonly #regimes = new Map<AssetId, RegimePoint[]>();
  #btcSwings: BtcSwings | undefined;
  readonly #funding = new Map<AssetId, FundingCache>();
  #polling: Promise<FeedSeries[]> | undefined;

  constructor(options: MarketDataOptions) {
    this.#options = options;
    this.#feed = new CandleFeed({
      source: options.venue,
      now: options.now,
      onError: (series, error) => options.onError?.(`candles ${series.market} ${series.interval}`, error),
    });
  }

  /**
   * Makes sure a series is followed with at least `bars` closed candles before now (the warm-up of
   * a bot); with it the daily candles of the market and of BTC, for the regime and for
   * Bitcoin's swings.
   */
  async follow(market: AssetId, interval: MarketCandleInterval, bars: number): Promise<void> {
    const btc = signalMarket('BTC');
    const days = Math.ceil((this.#options.now() - HISTORY_START) / MARKET_CANDLE_MS['1d']);
    await this.#ensure(market, '1d', days);
    if (market !== btc) await this.#ensure(btc, '1d', days);
    await this.#ensure(market, interval, bars + MARGIN_BARS);
  }

  async #ensure(market: AssetId, interval: MarketCandleInterval, bars: number): Promise<void> {
    const key = keyOf(market, interval);
    const found = this.#series.get(key);
    if (found !== undefined && found.keep >= bars) return;
    const loading = this.#loading.get(key);
    if (loading !== undefined) {
      await loading;
      return this.#ensure(market, interval, bars);
    }
    const load = this.#load(market, interval, bars).finally(() => this.#loading.delete(key));
    this.#loading.set(key, load);
    await load;
  }

  /**
   * The stored history, then the venue's candles since; from then on the feed brings each close. A
   * series read again for a longer warm-up keeps the candles it had: the feed never brings them
   * twice, and the stored history may still be behind them.
   */
  async #load(market: AssetId, interval: MarketCandleInterval, bars: number): Promise<void> {
    const step = MARKET_CANDLE_MS[interval];
    const lastClosed = Math.floor(this.#options.now() / step) * step - step;
    const from = lastClosed - (bars - 1) * step;
    const stored = await this.#options.history.candles(market, interval, new Date(from), new Date(lastClosed));
    // Read only now: a poll may have added a candle while the history was being read.
    const candles = merged(stored, this.#series.get(keyOf(market, interval))?.candles ?? []);
    this.#series.set(keyOf(market, interval), { candles, keep: bars });
    this.#tellMissing({ market, interval }, candles);
    const newest = candles.at(-1)?.start.getTime() ?? from - step;
    this.#feed.watch({ market, interval }, new Date(newest));
    await this.poll();
  }

  /** Reads the candles that closed; returns the series that have new ones. One read at a time. */
  async poll(): Promise<FeedSeries[]> {
    while (this.#polling !== undefined) await this.#polling;
    const polling = this.#poll().finally(() => {
      this.#polling = undefined;
    });
    this.#polling = polling;
    return polling;
  }

  async #poll(): Promise<FeedSeries[]> {
    const read = await this.#feed.poll();
    for (const batch of read) {
      const series = this.#series.get(keyOf(batch.market, batch.interval));
      if (series === undefined) continue;
      const newest = series.candles.at(-1);
      const last = newest?.start.getTime() ?? Number.NEGATIVE_INFINITY;
      const fresh = batch.candles
        .filter((c) => c.start.getTime() > last)
        .map((c): BacktestCandle => ({ ...c, source: 'hyperliquid' }));
      this.#tellMissing(batch, newest === undefined ? fresh : [newest, ...fresh]);
      series.candles.push(...fresh);
      const extra = series.candles.length - (series.keep + KEEP_EXTRA);
      if (extra > 0) series.candles.splice(0, extra);
      if (batch.interval === '1d') this.#forgetDaily(batch.market);
    }
    return read.map(({ market, interval }) => ({ market, interval }));
  }

  #tellMissing({ market, interval }: FeedSeries, candles: readonly BacktestCandle[]): void {
    const missing = missingIn(candles, MARKET_CANDLE_MS[interval]);
    if (missing !== null) this.#options.onMissing?.({ market, interval, ...missing });
  }

  /** When the feed reads next (ms), or null. */
  nextDue(): number | null {
    return this.#feed.nextDue();
  }

  /** The closed candles of a series after `after` (a candle start; null for all), oldest first. */
  candlesAfter(market: AssetId, interval: MarketCandleInterval, after: number | null): readonly BacktestCandle[] {
    const candles = this.#series.get(keyOf(market, interval))?.candles ?? [];
    if (after === null) return candles;
    const index = candles.findIndex((c) => c.start.getTime() > after);
    return index === -1 ? [] : candles.slice(index);
  }

  /** The kept candle of a series that starts at `start`, or null. */
  candleAt(market: AssetId, interval: MarketCandleInterval, start: number): BacktestCandle | null {
    const candles = this.#series.get(keyOf(market, interval))?.candles ?? [];
    return candles.find((c) => c.start.getTime() === start) ?? null;
  }

  /** What the daily closes of the market and of BTC tell, day after day. */
  daily(market: AssetId): DailyReadings {
    const btc = signalMarket('BTC');
    this.#btcSwings ??= new BtcSwings(this.#closesOf(btc));
    return { regimes: { market: this.#regimeOf(market), btc: this.#regimeOf(btc) }, btcSwings: this.#btcSwings };
  }

  #forgetDaily(market: AssetId): void {
    this.#regimes.delete(market);
    if (market === signalMarket('BTC')) this.#btcSwings = undefined;
  }

  #closesOf(market: AssetId): DailyClose[] {
    const days = this.#series.get(keyOf(market, '1d'))?.candles ?? [];
    return days.map(({ start, close }) => ({ start, close }));
  }

  #regimeOf(market: AssetId): RegimePoint[] {
    const cached = this.#regimes.get(market);
    if (cached !== undefined) return cached;
    const points = regimeSeries(this.#closesOf(market));
    this.#regimes.set(market, points);
    return points;
  }

  /**
   * The funding rates its venue paid for the market from `from` (an hour start), by hour. Read from
   * the venue at most once a minute per market; an hour not paid yet is simply missing.
   */
  async fundingRates(market: AssetId, from: number): Promise<ReadonlyMap<number, DecimalString>> {
    const cache = this.#funding.get(market) ?? { rates: new Map<number, DecimalString>(), readAt: 0 };
    this.#funding.set(market, cache);
    const now = this.#options.now();
    const lastEnded = Math.floor(now / HOUR) * HOUR - HOUR;
    const known = cache.rates.has(lastEnded) && hasAll(cache.rates, from, lastEnded);
    if (known || now - cache.readAt < FUNDING_EVERY_MS) return cache.rates;
    cache.readAt = now;
    const start = Math.max(from, lastEnded - (FUNDING_HOURS - 1) * HOUR);
    try {
      const paid = this.#options.funding.find((provider) => provider.supports(market));
      const window = { market, from: new Date(start), to: new Date(lastEnded) };
      for (const rate of (await paid?.fundingHistory(window)) ?? []) cache.rates.set(rate.at.getTime(), rate.rate);
    } catch (error) {
      this.#options.onError?.(`funding ${market}`, error);
    }
    for (const hour of cache.rates.keys()) if (hour < now - 3 * FUNDING_HOURS * HOUR) cache.rates.delete(hour);
    return cache.rates;
  }
}

/** The candles of both, one per start, oldest first; the stored one where both have it. */
function merged(stored: readonly BacktestCandle[], kept: readonly BacktestCandle[]): BacktestCandle[] {
  const byStart = new Map([...kept, ...stored].map((c) => [c.start.getTime(), c]));
  return [...byStart.values()].sort((a, b) => a.start.getTime() - b.start.getTime());
}

/** The holes between candles in order: how many are missing and where the first is; null for none. */
function missingIn(candles: readonly BacktestCandle[], step: number): { count: number; first: Date } | null {
  let count = 0;
  let first: Date | null = null;
  let last: number | null = null;
  for (const { start } of candles) {
    const at = start.getTime();
    if (last !== null && at > last + step) {
      count += (at - last) / step - 1;
      first ??= new Date(last + step);
    }
    last = at;
  }
  return first === null ? null : { count, first };
}

function hasAll(rates: ReadonlyMap<number, DecimalString>, from: number, to: number): boolean {
  for (let hour = from; hour <= to; hour += HOUR) if (!rates.has(hour)) return false;
  return true;
}
