import { candleStart, timeframeMs, type Timeframe } from '../definition/timeframe.ts';
import { sourceValue, type Bar } from '../indicators/bar.ts';
import { indicatorKey, type CompiledStrategy } from './compile.ts';

/**
 * The candles a strategy reads, one closed main candle at a time: its indicators, and the candles of
 * the higher timeframe built from the main ones (so the two never disagree, and a filter candle is
 * known only once its last main candle has closed: no look-ahead).
 */

/** The filter candle being built: `whole` when it started with the first main candle of its period. */
export interface PartialCandle {
  readonly bar: Bar;
  readonly whole: boolean;
}

export interface SeriesState {
  /** One state per indicator, in the order of `CompiledStrategy.indicators`. */
  readonly indicators: readonly unknown[];
  /** Last values of the filter indicators: they change only when a filter candle closes. */
  readonly filterValues: Readonly<Record<string, number | null>>;
  readonly filterBar: Bar | null;
  readonly partial: PartialCandle | null;
}

export function initialSeries(compiled: CompiledStrategy): SeriesState {
  return {
    indicators: compiled.indicators.map((i) => i.indicator.init()),
    filterValues: {},
    filterBar: null,
    partial: null,
  };
}

function merge(candle: Bar, bar: Bar): Bar {
  return {
    time: candle.time,
    open: candle.open,
    high: Math.max(candle.high, bar.high),
    low: Math.min(candle.low, bar.low),
    close: bar.close,
    volume: candle.volume + bar.volume,
  };
}

/**
 * Adds a main candle to the filter candle of its period. A filter candle closes with the main candle
 * that ends its period; the first one is dropped if the bot started in the middle of it.
 */
export function aggregate(
  partial: PartialCandle | null,
  bar: Bar,
  main: Timeframe,
  filter: Timeframe,
): { readonly partial: PartialCandle | null; readonly closed: Bar | null } {
  const start = candleStart(bar.time, filter);
  const current: PartialCandle =
    partial?.bar.time === start
      ? { bar: merge(partial.bar, bar), whole: partial.whole }
      : { bar: { ...bar, time: start }, whole: bar.time === start };
  if (bar.time + timeframeMs(main) < start + timeframeMs(filter)) return { partial: current, closed: null };
  return { partial: null, closed: current.whole ? current.bar : null };
}

function outputsOf(name: string, value: Readonly<Record<string, number>> | null, outputs: readonly string[]) {
  return outputs.map((output) => [indicatorKey(name, output), value?.[output] ?? null] as const);
}

/** The values of one bar: every indicator output and the bar values the conditions read. */
export interface Advance {
  readonly series: SeriesState;
  readonly values: Readonly<Record<string, number | null>>;
}

function updateFilter(compiled: CompiledStrategy, state: SeriesState, closed: Bar): SeriesState {
  const indicators = [...state.indicators];
  const values: Record<string, number | null> = {};
  compiled.indicators.forEach((compiledIndicator, i) => {
    if (compiledIndicator.series !== 'filter') return;
    const step = compiledIndicator.indicator.update(indicators[i], closed);
    indicators[i] = step.state;
    for (const [key, value] of outputsOf(compiledIndicator.name, step.value, compiledIndicator.indicator.outputs)) {
      values[key] = value;
    }
  });
  return { ...state, indicators, filterValues: values, filterBar: closed };
}

/** One closed main candle through the series: the filter candle if it closed, then the main indicators. */
export function advance(compiled: CompiledStrategy, state: SeriesState, bar: Bar): Advance {
  let next = state;
  const { filterTimeframe, timeframe } = compiled.definition;
  if (filterTimeframe !== undefined) {
    const built = aggregate(state.partial, bar, timeframe, filterTimeframe);
    next = { ...next, partial: built.partial };
    if (built.closed !== null) next = updateFilter(compiled, next, built.closed);
  }
  const indicators = [...next.indicators];
  const values: Record<string, number | null> = { ...next.filterValues };
  compiled.indicators.forEach((compiledIndicator, i) => {
    if (compiledIndicator.series !== 'main') return;
    const step = compiledIndicator.indicator.update(indicators[i], bar);
    indicators[i] = step.state;
    for (const [key, value] of outputsOf(compiledIndicator.name, step.value, compiledIndicator.indicator.outputs)) {
      values[key] = value;
    }
  });
  for (const { key, series, source } of compiled.bars) {
    const candle = series === 'main' ? bar : next.filterBar;
    values[key] = candle === null ? null : sourceValue(candle, source);
  }
  return { series: { ...next, indicators }, values };
}
