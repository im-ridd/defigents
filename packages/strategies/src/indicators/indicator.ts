import type { z } from 'zod';
import type { Bar } from './bar.ts';

/**
 * The outputs of an indicator at one bar, by name: `value` for most, `upper` / `middle` / `lower`
 * for bands, `macd` / `signal` / `histogram` for MACD.
 */
export type IndicatorValue<O extends string = string> = Readonly<Record<O, number>>;

/** One update: the next state and the value at this bar, `null` while the indicator warms up. */
export interface IndicatorStep<S, O extends string = string> {
  readonly state: S;
  readonly value: IndicatorValue<O> | null;
}

/**
 * An indicator of the registry (ADR 0040, "blocchi del motore"): computed incrementally, one closed
 * bar at a time (state + bar → state and value), never by recomputing the series.
 */
export interface IndicatorDefinition<P, S, O extends string> {
  /** Stable name used by strategy definitions, e.g. `ema`. */
  readonly type: string;
  /** Parameters with their bounds and defaults; strict, so a misspelt key is refused. */
  readonly params: z.ZodType<P>;
  readonly outputs: readonly [O, ...O[]];
  /** Bars an indicator consumes up to its first value (TA-Lib's lookback + 1). */
  warmup(params: P): number;
  init(params: P): S;
  update(params: P, state: S, bar: Bar): IndicatorStep<S, O>;
}

/**
 * An indicator with its parameters fixed, as the registry creates it for a strategy. Its state is
 * opaque here but always plain data (objects, arrays, finite numbers, `null`): a bot saves it as
 * JSON and resumes from it after a restart. An update never mutates the state it receives.
 */
export interface Indicator {
  readonly type: string;
  readonly outputs: readonly string[];
  readonly warmup: number;
  init(): unknown;
  /** `state` must come from `init` or from an earlier `update` of an indicator of the same type and parameters. */
  update(state: unknown, bar: Bar): IndicatorStep<unknown>;
}

export function bindIndicator<P, S, O extends string>(definition: IndicatorDefinition<P, S, O>, params: P): Indicator {
  return {
    type: definition.type,
    outputs: definition.outputs,
    warmup: definition.warmup(params),
    init: () => definition.init(params),
    update: (state, bar) => definition.update(params, state as S, bar),
  };
}

/** Runs an indicator over a whole series, oldest bar first: one value (or `null`) per bar. */
export function indicatorSeries(indicator: Indicator, bars: readonly Bar[]): (IndicatorValue | null)[] {
  let state = indicator.init();
  return bars.map((bar) => {
    const step = indicator.update(state, bar);
    state = step.state;
    return step.value;
  });
}
