import {
  closedCandles,
  HYPERLIQUID,
  MARKET_CANDLE_INTERVALS,
  MARKET_CANDLE_MS,
  perpAssetId,
  perpCoin,
  type AssetId,
  type FundingHistoryProvider,
  type FundingRate,
  type MarketCandle,
  type MarketCandleInterval,
  type MarketCandleProvider,
} from '@defigents/core';
import type { Clock } from '@defigents/providers';
import { STRATEGY_CATALOG } from '@defigents/strategies';
import { errorText, log } from '../log.ts';

/**
 * The history of the strategies' markets (Agents 4-4, ADR 0044): candles of every interval from
 * every source that has the market, and the funding each venue paid. Each run reads a few pages per
 * series: forward to the last closed candle (or hour), then back towards the start of the source's
 * history, so a first fill spreads over several runs. Each series on its own: one failing leaves the
 * others; the job still fails at the end, so the admin page shows it.
 */

/**
 * The markets the strategies of the catalog trade (ADR 0044: BTC and ETH first): a bot can only run
 * on one of them, so its history is always kept. BTC always, for the regime.
 */
export const STRATEGY_MARKETS: readonly AssetId[] = [
  ...new Set(
    ['BTC', ...STRATEGY_CATALOG.flatMap((s) => s.params.markets)].map((coin) => perpAssetId(HYPERLIQUID, coin)),
  ),
];

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

/**
 * How far back the history of each interval goes, in days (none: as far as the source has it).
 * Short candles over many years would weigh much and serve no strategy of the first catalogue.
 */
export const HISTORY_DAYS: Readonly<Record<MarketCandleInterval, number | undefined>> = {
  '15m': 365,
  '1h': 3 * 365,
  '4h': undefined,
  '1d': undefined,
};

/** Requests per series and run: a first fill of years takes a few runs. */
const CANDLE_PAGES_PER_RUN = 4;
const FUNDING_PAGES_PER_RUN = 8;
/** Funding read again each run: the last week, so the hours read live while predicted get their settled rate. */
const FUNDING_RECENT_HOURS = 7 * 24;

/** A series of candles: a market, an interval and a source. */
export interface CandleSeriesRef {
  readonly market: AssetId;
  readonly interval: MarketCandleInterval;
  readonly source: string;
}

export interface MarketHistoryStore {
  /** First and last candle start stored of a series, or null when it has none. */
  candleBounds(series: CandleSeriesRef): Promise<{ readonly first: Date; readonly last: Date } | null>;
  /** Stores closed candles; returns how many were written. */
  saveCandles(series: CandleSeriesRef, candles: readonly MarketCandle[]): Promise<number>;
  /** The oldest hour of funding stored for a venue and coin, or null. */
  oldestFunding(venue: string, coin: string): Promise<Date | null>;
  /** Stores hourly funding rates of a venue and coin; returns how many were written. */
  saveFunding(venue: string, coin: string, rates: readonly FundingRate[]): Promise<number>;
}

export interface MarketHistoryDependencies {
  readonly markets: readonly AssetId[];
  readonly candles: readonly MarketCandleProvider[];
  readonly funding: readonly FundingHistoryProvider[];
  readonly store: MarketHistoryStore;
  readonly clock: Clock;
  /**
   * Series whose older history is all read, in this process: not asked again until a restart (a
   * source answers nothing before its history, and asking costs a request).
   */
  readonly exhausted: Set<string>;
}

/** Runs each task on its own; throws the first failure after all of them ran. */
async function eachSeries(tasks: readonly { id: string; run: () => Promise<number> }[]): Promise<number> {
  let written = 0;
  let firstFailure: Error | undefined;
  for (const task of tasks) {
    try {
      written += await task.run();
    } catch (error) {
      firstFailure ??= error instanceof Error ? error : new Error(errorText(error));
      log.warn('market history series failed', { series: task.id, error: errorText(error) });
    }
  }
  if (firstFailure !== undefined) throw firstFailure;
  return written;
}

const seriesKey = (kind: string, source: string, market: AssetId, interval = ''): string =>
  `${kind}|${source}|${market}|${interval}`;

/** Reads the candles of one series forward to the last closed one, then back; returns those written. */
async function refreshCandleSeries(
  provider: MarketCandleProvider,
  series: CandleSeriesRef,
  deps: MarketHistoryDependencies,
): Promise<number> {
  const { market, interval } = series;
  const step = MARKET_CANDLE_MS[interval];
  const span = (provider.maxCandles - 1) * step;
  const now = deps.clock.now();
  const lastClosed = Math.floor(now / step) * step - step;
  const days = HISTORY_DAYS[interval];
  const floor = days === undefined ? 0 : lastClosed - days * DAY_MS;
  let pages = CANDLE_PAGES_PER_RUN;
  let written = 0;
  const read = async (from: number, to: number): Promise<MarketCandle[]> => {
    pages -= 1;
    const candles = await provider.marketCandles({ market, interval, from: new Date(from), to: new Date(to) });
    return closedCandles(candles, interval, now);
  };

  const bounds = await deps.store.candleBounds(series);
  // Forward: from the candle after the last stored (a new series: the newest page).
  let from = bounds ? bounds.last.getTime() + step : Math.max(floor, lastClosed - span);
  while (pages > 0 && from <= lastClosed) {
    const to = Math.min(lastClosed, from + span);
    written += await deps.store.saveCandles(series, await read(from, to));
    from = to + step;
  }

  // Back: before the first stored, until the source has nothing older or the depth is reached.
  const key = seriesKey('candles', series.source, market, interval);
  const first = bounds?.first.getTime() ?? (await deps.store.candleBounds(series))?.first.getTime();
  if (deps.exhausted.has(key) || first === undefined) return written;
  let to = first - step;
  while (pages > 0 && to >= floor) {
    const start = Math.max(floor, to - span);
    const candles = await read(start, to);
    if (candles.length === 0) break;
    written += await deps.store.saveCandles(series, candles);
    to = start - step;
  }
  if (to < floor || pages > 0) deps.exhausted.add(key);
  return written;
}

/** Candles of every strategy market and interval, from every source that has the market. */
export function refreshMarketCandles(deps: MarketHistoryDependencies): Promise<number> {
  const tasks = deps.markets.flatMap((market) =>
    deps.candles
      .filter((provider) => provider.supports(market))
      .flatMap((provider) =>
        MARKET_CANDLE_INTERVALS.map((interval) => {
          const series = { market, interval, source: provider.source };
          return {
            id: seriesKey('candles', provider.source, market, interval),
            run: () => refreshCandleSeries(provider, series, deps),
          };
        }),
      ),
  );
  return eachSeries(tasks);
}

/** The funding of one venue and market: the last week again, then back; returns the hours written. */
async function refreshFundingSeries(
  provider: FundingHistoryProvider,
  market: AssetId,
  deps: MarketHistoryDependencies,
): Promise<number> {
  const coin = perpCoin(market);
  const span = (provider.maxHours - 1) * HOUR_MS;
  // The hour before the current one is the newest paid.
  const lastPaid = Math.floor(deps.clock.now() / HOUR_MS) * HOUR_MS - HOUR_MS;
  const save = (rates: readonly FundingRate[]): Promise<number> => deps.store.saveFunding(provider.venue, coin, rates);
  const ask = (from: number, to: number): Promise<readonly FundingRate[]> =>
    provider.fundingHistory({ market, from: new Date(from), to: new Date(to) });

  const recentFrom = lastPaid - (Math.min(FUNDING_RECENT_HOURS, provider.maxHours) - 1) * HOUR_MS;
  let written = await save(await ask(recentFrom, lastPaid));

  const key = seriesKey('funding', provider.venue, market);
  if (deps.exhausted.has(key)) return written;
  const oldest = (await deps.store.oldestFunding(provider.venue, coin))?.getTime() ?? recentFrom;
  let to = oldest - HOUR_MS;
  for (let page = 1; page < FUNDING_PAGES_PER_RUN; page += 1) {
    const from = to - span;
    const rates = await ask(from, to);
    if (rates.length === 0) {
      deps.exhausted.add(key);
      break;
    }
    written += await save(rates);
    to = from - HOUR_MS;
  }
  return written;
}

/** The past funding of every strategy market, from every venue that has it. */
export function refreshFundingHistory(deps: MarketHistoryDependencies): Promise<number> {
  const tasks = deps.markets.flatMap((market) =>
    deps.funding
      .filter((provider) => provider.supports(market))
      .map((provider) => ({
        id: seriesKey('funding', provider.venue, market),
        run: () => refreshFundingSeries(provider, market, deps),
      })),
  );
  return eachSeries(tasks);
}
