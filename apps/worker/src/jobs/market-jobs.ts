import {
  chainId,
  describedCoins,
  evmChainId,
  FigureIndex,
  marketReading,
  marketRegime,
  marketSignals,
  READING_WINDOWS,
  sidesOfCoins,
  nativeAssetId,
  REGIME_DAYS,
  regimeValue,
  type CandleProvider,
  type ChartAsset,
  type MarketMetric,
  type MarketMetricsProvider,
  type MarketSignal,
  type MetricFigure,
} from '@defigents/core';
import type { Clock } from '@defigents/providers';
import { errorText, log } from '../log.ts';

/**
 * Market context jobs (ADR 0034, SM-2c): every source read on its own, so one failing leaves the
 * others' figures; the job still fails at the end, so the admin page shows it.
 */

const DAY_MS = 86_400_000;
/** Daily candles asked for the regime: the 200 days, a margin for the open one and gaps. */
const REGIME_CANDLES = REGIME_DAYS + 10;

/** The coins whose regime is read, as the candle providers know them. */
export const REGIME_COINS: readonly ChartAsset[] = [
  { asset: nativeAssetId(chainId('bip122', '000000000019d6689c085ae165831e93'), 0), symbol: 'BTC' },
  { asset: nativeAssetId(evmChainId(1), 60), symbol: 'ETH' },
];

export interface MarketDependencies {
  readonly providers: readonly MarketMetricsProvider[];
  /** Daily candles for the regime; absent in the jobs that do not read it. */
  readonly candles?: CandleProvider | undefined;
  readonly save: (metrics: readonly MarketMetric[]) => Promise<number>;
  /** The coins Hyperliquid describes now and the ones held in a trial, the scope of the venue-wide sources; absent: no scope. */
  readonly coins?: (() => Promise<readonly string[]>) | undefined;
  readonly clock: Clock;
}

/** The regime of BTC and ETH from their daily closes, now (venue `binance`, the candles' source). */
export async function regimeMetrics(candles: CandleProvider, clock: Clock): Promise<MarketMetric[]> {
  const now = clock.now();
  const answer = await candles.getCandles({
    assets: REGIME_COINS,
    interval: '1d',
    from: new Date(now - (REGIME_CANDLES - 1) * DAY_MS),
    count: REGIME_CANDLES,
  });
  const at = new Date(now);
  return REGIME_COINS.flatMap(({ asset, symbol }) => {
    const reading = marketRegime((answer.get(asset) ?? []).map((c) => c.close));
    if (reading === undefined || symbol === null) return [];
    const figure = (metric: MarketMetric['metric'], value: MarketMetric['value']): MarketMetric => ({
      venue: 'binance',
      metric,
      subject: symbol,
      value,
      at,
    });
    return [
      figure('regime', regimeValue(reading.regime)),
      figure('return-30d', reading.return30d),
      figure('sma-200-distance', reading.sma200Distance),
    ];
  });
}

/** Reads every source and saves what came; returns the figures written. */
export async function readMarket(deps: MarketDependencies): Promise<number> {
  const figures: MarketMetric[] = [];
  let firstFailure: Error | undefined;
  const coins = deps.coins ? await deps.coins() : undefined;
  const scope = coins === undefined ? undefined : { coins };
  const reads: { id: string; read: () => Promise<readonly MarketMetric[]> }[] = [
    ...deps.providers.map((p) => ({ id: p.id, read: () => p.metrics(scope) })),
  ];
  const { candles } = deps;
  if (candles) reads.push({ id: 'regime', read: () => regimeMetrics(candles, deps.clock) });
  for (const { id, read } of reads) {
    try {
      figures.push(...(await read()));
    } catch (error) {
      firstFailure ??= error instanceof Error ? error : new Error(errorText(error));
      log.warn('market source failed', { source: id, error: errorText(error) });
    }
  }
  const written = figures.length > 0 ? await deps.save(figures) : 0;
  if (firstFailure !== undefined) throw firstFailure;
  return written;
}

/** A signal as recorded: with the coin's price and the moment it was read. */
export type RecordedSignal = MarketSignal & { readonly price: MarketMetric['value']; readonly at: Date };

export interface SignalDependencies {
  /** The newest figure of every series measured between `since` and `at`. */
  readonly figures: (since: Date, at: Date) => Promise<readonly MetricFigure[]>;
  /** The best traders' positioning rows at the newest reading between `since` and `at`. */
  readonly positioning: (since: Date, at: Date) => Promise<readonly { asset: string; longs: number; shorts: number }[]>;
  /** The liquidations between `since` and `at`, added up per venue and coin (SM-2h). */
  readonly liquidations: (since: Date, at: Date) => Promise<readonly MetricFigure[]>;
  readonly save: (signals: readonly RecordedSignal[]) => Promise<number>;
  readonly clock: Clock;
}

/**
 * The market signals active now (SM-2d), with the coin's price, recorded so their results can be
 * measured; the database keeps one per rule, coin and day. Returns the signals written.
 */
export async function recordMarketSignals(deps: SignalDependencies): Promise<number> {
  const now = deps.clock.now();
  const { freshMs, dayMs, daySlackMs } = READING_WINDOWS;
  const [current, dayAgo, positioning, liquidations] = await Promise.all([
    deps.figures(new Date(now - freshMs), new Date(now)),
    deps.figures(new Date(now - dayMs - daySlackMs), new Date(now - dayMs)),
    deps.positioning(new Date(now - dayMs), new Date(now)),
    deps.liquidations(new Date(now - dayMs), new Date(now)),
  ]);
  const index = new FigureIndex(current);
  const sides = sidesOfCoins(describedCoins(index), positioning);
  const at = new Date(now);
  const reading = marketReading(index, new FigureIndex(dayAgo), sides, new FigureIndex(liquidations));
  const signals = marketSignals(reading).flatMap((signal) => {
    const price = index.get('hyperliquid', 'price', signal.subject);
    return price === null ? [] : [{ ...signal, price, at }];
  });
  return deps.save(signals);
}
