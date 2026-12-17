import { z } from 'zod';
import { priceSourceSchema, sourceValue, type Bar } from './bar.ts';
import type { IndicatorDefinition } from './indicator.ts';
import { EMPTY_SMOOTHING, emaRecurrence, mean, pushWindow, smooth, sum, type Smoothing } from './math.ts';

/** Longest look-back an indicator accepts: bounds the state a bot saves. */
export const MAX_PERIOD = 1000;

export const periodSchema = z.number().int().min(1).max(MAX_PERIOD);

const averageParams = z.strictObject({ period: periodSchema, source: priceSourceSchema.default('close') });
type AverageParams = z.infer<typeof averageParams>;

interface WindowState {
  readonly window: readonly number[];
}

function windowed(
  period: number,
  state: WindowState,
  input: number,
  compute: (window: readonly number[]) => number,
): { state: WindowState; value: { value: number } | null } {
  const window = pushWindow(state.window, input, period);
  return { state: { window }, value: window.length < period ? null : { value: compute(window) } };
}

/** Simple moving average. */
export const sma: IndicatorDefinition<AverageParams, WindowState, 'value'> = {
  type: 'sma',
  params: averageParams,
  outputs: ['value'],
  warmup: (p) => p.period,
  init: () => ({ window: [] }),
  update: (p, s, bar) => windowed(p.period, s, sourceValue(bar, p.source), mean),
};

/** Linearly weighted moving average: weight 1 for the oldest input, `period` for the newest. */
export const wma: IndicatorDefinition<AverageParams, WindowState, 'value'> = {
  type: 'wma',
  params: averageParams,
  outputs: ['value'],
  warmup: (p) => p.period,
  init: () => ({ window: [] }),
  update: (p, s, bar) =>
    windowed(p.period, s, sourceValue(bar, p.source), (window) => {
      const weighted = sum(window.map((v, i) => v * (i + 1)));
      return weighted / ((window.length * (window.length + 1)) / 2);
    }),
};

/**
 * Exponential moving average, TA-Lib's convention: seeded with the simple average of the first
 * `period` inputs, so the first value comes at bar `period` (not at the first bar).
 */
export const ema: IndicatorDefinition<AverageParams, Smoothing, 'value'> = {
  type: 'ema',
  params: averageParams,
  outputs: ['value'],
  warmup: (p) => p.period,
  init: () => EMPTY_SMOOTHING,
  update: (p, s, bar) => {
    const state = smooth(s, sourceValue(bar, p.source), p.period, emaRecurrence);
    return { state, value: state.value === null ? null : { value: state.value } };
  },
};

const volumeParams = z.strictObject({ period: periodSchema.default(20) });

/** Average traded volume of the last `period` bars (an SMA of the volume). */
export const volumeSma: IndicatorDefinition<z.infer<typeof volumeParams>, WindowState, 'value'> = {
  type: 'volume-sma',
  params: volumeParams,
  outputs: ['value'],
  warmup: (p) => p.period,
  init: () => ({ window: [] }),
  update: (p, s, bar: Bar) => windowed(p.period, s, bar.volume, mean),
};
