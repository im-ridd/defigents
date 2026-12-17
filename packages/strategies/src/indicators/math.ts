/** Building blocks shared by the indicators: rolling windows and the two smoothings (EMA, Wilder). */

/** The last `size` values after `value`, as a new array (the indicators' states are never mutated). */
export function pushWindow(window: readonly number[], value: number, size: number): number[] {
  const kept = window.length < size ? window : window.slice(window.length - size + 1);
  return [...kept, value];
}

export function sum(values: readonly number[]): number {
  let total = 0;
  for (const v of values) total += v;
  return total;
}

export function mean(values: readonly number[]): number {
  return sum(values) / values.length;
}

/**
 * A smoothed average seeded like TA-Lib: the plain mean of the first `period` inputs, then one
 * recursive step per input. `value` stays `null` until the seed is complete.
 */
export interface Smoothing {
  readonly seed: readonly number[];
  readonly value: number | null;
}

export const EMPTY_SMOOTHING: Smoothing = { seed: [], value: null };

type Recurrence = (previous: number, input: number, period: number) => number;

/** Exponential average, k = 2 / (period + 1), written as TA-Lib writes it. */
export const emaRecurrence: Recurrence = (previous, input, period) =>
  (input - previous) * (2 / (period + 1)) + previous;

/** Wilder's average (RMA, used by RSI and ATR): k = 1 / period. */
export const wilderRecurrence: Recurrence = (previous, input, period) => (previous * (period - 1) + input) / period;

export function smooth(state: Smoothing, input: number, period: number, recurrence: Recurrence): Smoothing {
  if (state.value !== null) return { seed: [], value: recurrence(state.value, input, period) };
  const seed = [...state.seed, input];
  return seed.length < period ? { seed, value: null } : { seed: [], value: mean(seed) };
}
