import type { MarketReadings } from '../conditions/condition.ts';
import { timeframeMs } from '../definition/timeframe.ts';
import { InvalidStrategyError } from '../errors.ts';
import type { Bar } from '../indicators/bar.ts';
import type { PositionSide } from '../strategy/events.ts';
import { resolvedKey, type CompiledStrategy } from '../strategy/compile.ts';
import { advance, initialSeries } from '../strategy/series.ts';

/** What a strategy says at the close of a candle, apart from any bot: no money, no pauses. */
export interface StrategyReading {
  readonly bar: Bar;
  /** The side its entry conditions ask for, or null. */
  readonly entry: PositionSide | null;
  readonly exitLong: boolean;
  readonly exitShort: boolean;
  /** The indicator its stops are counted in, in units of price; null while it warms up. */
  readonly atr: number | null;
}

/** The distances of the stop and of the trailing stop, as multiples of one indicator. */
export interface StopMultiples {
  readonly indicator: string;
  readonly stop: number;
  readonly trailing: number;
}

export function stopMultiples(compiled: CompiledStrategy): StopMultiples {
  const { stop, trailing } = compiled.definition.exits;
  const distance = trailing?.distance;
  if (!('indicator' in stop) || distance === undefined || !('indicator' in distance)) {
    throw new InvalidStrategyError('An idea needs a stop and a trailing stop in multiples of an indicator');
  }
  const [indicator, other] = [stop, distance].map((d) => resolvedKey(compiled, d.indicator, d.output));
  if (indicator === undefined || indicator !== other) {
    throw new InvalidStrategyError('An idea counts both stops in the same indicator');
  }
  return { indicator, stop: stop.multiple, trailing: distance.multiple };
}

/** The strategy at each of some closed candles, oldest first; `readings` tells what was known at a moment. */
export function readStrategy(
  compiled: CompiledStrategy,
  bars: readonly Bar[],
  readings: (time: number) => MarketReadings,
): StrategyReading[] {
  const { conditions, keys } = compiled;
  const length = timeframeMs(compiled.definition.timeframe);
  const atrKey = stopMultiples(compiled).indicator;
  const counters = Array.from({ length: compiled.counters }, () => 0);
  let series = initialSeries(compiled);
  let previous: Readonly<Record<string, number | null>> = {};
  return bars.map((bar) => {
    const step = advance(compiled, series, bar);
    series = step.series;
    const inputs = { values: step.values, previous, ...readings(bar.time + length) };
    previous = step.values;
    const ready = keys.every((key) => (step.values[key] ?? null) !== null);
    const holds = (condition: (typeof conditions)['entryLong']): boolean =>
      ready && condition?.(inputs, counters) === true;
    const [long, short] = [holds(conditions.entryLong), holds(conditions.entryShort)];
    const side: PositionSide = long ? 'long' : 'short';
    return {
      bar,
      entry: long === short ? null : side,
      exitLong: holds(conditions.exitLong),
      exitShort: holds(conditions.exitShort),
      atr: step.values[atrKey] ?? null,
    };
  });
}
