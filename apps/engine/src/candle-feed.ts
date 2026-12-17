import {
  closedCandles,
  MARKET_CANDLE_MS,
  type AssetId,
  type MarketCandle,
  type MarketCandleInterval,
  type MarketCandleProvider,
} from '@defigents/core';

/**
 * The closed candles of the bots' markets (Agents 4-4, ADR 0044): a bot decides when a candle of its
 * timeframe closes. Right after a close the feed reads the venue's REST candles from the last one the
 * bot saw: the exact closed candle, and after a gap (a restart, the venue down) every one missed,
 * oldest first, before the bot decides. A venue a little late with the close is asked again shortly.
 *
 * The plan had the venue's websocket as the trigger; a timer on the candle's close is as prompt and
 * the REST answer is the truth either way, so there is no second stream to keep alive.
 */

/** Wait after a close before reading, so the venue has the candle closed. */
const SETTLE_MS = 1500;
/** A read that brought nothing new, or failed, is tried again after this. */
const RETRY_MS = 5000;

export interface FeedSeries {
  readonly market: AssetId;
  readonly interval: MarketCandleInterval;
}

/** New closed candles of one series, oldest first. */
export interface ClosedCandles extends FeedSeries {
  readonly candles: readonly MarketCandle[];
}

interface Watched extends FeedSeries {
  /** Start of the newest closed candle delivered (or that the bot already had). */
  last: number;
  /** No read before this (a retry after an empty answer or a failure). */
  notBefore: number;
}

export interface CandleFeedOptions {
  readonly source: MarketCandleProvider;
  readonly now: () => number;
  readonly onError?: ((series: FeedSeries, error: unknown) => void) | undefined;
}

const keyOf = (series: FeedSeries): string => `${series.market}|${series.interval}`;

export class CandleFeed {
  readonly #options: CandleFeedOptions;
  readonly #watched = new Map<string, Watched>();

  constructor(options: CandleFeedOptions) {
    this.#options = options;
  }

  /**
   * Follows a series from the candle after `last` (the newest closed candle the bot already has, from
   * the stored history). Watching it again moves it only forward.
   */
  watch(series: FeedSeries, last: Date): void {
    const found = this.#watched.get(keyOf(series));
    const start = Math.max(last.getTime(), found?.last ?? Number.NEGATIVE_INFINITY);
    this.#watched.set(keyOf(series), { ...series, last: start, notBefore: found?.notBefore ?? 0 });
  }

  unwatch(series: FeedSeries): void {
    this.#watched.delete(keyOf(series));
  }

  /** When the next read is due (milliseconds), or null with nothing watched. */
  nextDue(): number | null {
    let due: number | null = null;
    for (const watched of this.#watched.values()) {
      const at = this.#dueAt(watched);
      if (due === null || at < due) due = at;
    }
    return due;
  }

  #dueAt(watched: Watched): number {
    const step = MARKET_CANDLE_MS[watched.interval];
    return Math.max(watched.last + 2 * step + SETTLE_MS, watched.notBefore);
  }

  /** Reads every series whose next candle has closed; returns those that brought new candles. */
  async poll(): Promise<ClosedCandles[]> {
    const out: ClosedCandles[] = [];
    for (const watched of [...this.#watched.values()]) {
      if (this.#options.now() < this.#dueAt(watched)) continue;
      const candles = await this.#read(watched);
      if (candles.length > 0) out.push({ market: watched.market, interval: watched.interval, candles });
    }
    return out;
  }

  async #read(watched: Watched): Promise<MarketCandle[]> {
    const { source, now } = this.#options;
    const step = MARKET_CANDLE_MS[watched.interval];
    const from = watched.last + step;
    const to = Math.min(Math.floor(now() / step) * step - step, from + (source.maxCandles - 1) * step);
    try {
      const read = await source.marketCandles({
        market: watched.market,
        interval: watched.interval,
        from: new Date(from),
        to: new Date(to),
      });
      const fresh = closedCandles(read, watched.interval, now()).filter((c) => c.start.getTime() >= from);
      const newest = fresh.at(-1);
      if (newest === undefined) {
        watched.notBefore = now() + RETRY_MS;
        return [];
      }
      watched.last = newest.start.getTime();
      watched.notBefore = 0;
      return fresh;
    } catch (error) {
      watched.notBefore = now() + RETRY_MS;
      this.#options.onError?.(watched, error);
      return [];
    }
  }
}
