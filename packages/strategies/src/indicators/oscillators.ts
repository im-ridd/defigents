import { z } from 'zod';
import { priceSourceSchema, sourceValue } from './bar.ts';
import type { IndicatorDefinition } from './indicator.ts';
import { periodSchema } from './moving-averages.ts';
import { EMPTY_SMOOTHING, emaRecurrence, mean, pushWindow, smooth, wilderRecurrence, type Smoothing } from './math.ts';

const rsiParams = z.strictObject({
  period: periodSchema.min(2).default(14),
  source: priceSourceSchema.default('close'),
});

interface RsiState {
  readonly previous: number | null;
  readonly gain: Smoothing;
  readonly loss: Smoothing;
}

/**
 * Relative strength index, Wilder's (as TA-Lib): averages of gains and losses seeded with the mean
 * of the first `period` changes, first value at bar `period + 1`. Convention of ours: a series that
 * does not move gives 50 (TA-Lib gives 0 when both averages are below 1e-8).
 */
export const rsi: IndicatorDefinition<z.infer<typeof rsiParams>, RsiState, 'value'> = {
  type: 'rsi',
  params: rsiParams,
  outputs: ['value'],
  warmup: (p) => p.period + 1,
  init: () => ({ previous: null, gain: EMPTY_SMOOTHING, loss: EMPTY_SMOOTHING }),
  update: (p, s, bar) => {
    const input = sourceValue(bar, p.source);
    if (s.previous === null) return { state: { ...s, previous: input }, value: null };
    const change = input - s.previous;
    const gain = smooth(s.gain, change > 0 ? change : 0, p.period, wilderRecurrence);
    const loss = smooth(s.loss, change < 0 ? -change : 0, p.period, wilderRecurrence);
    const state = { previous: input, gain, loss };
    if (gain.value === null || loss.value === null) return { state, value: null };
    const total = gain.value + loss.value;
    return { state, value: { value: total === 0 ? 50 : 100 * (gain.value / total) } };
  },
};

const macdParams = z
  .strictObject({
    fast: periodSchema.min(2).default(12),
    slow: periodSchema.min(2).default(26),
    signal: periodSchema.default(9),
    source: priceSourceSchema.default('close'),
  })
  .refine((p) => p.fast < p.slow, { message: 'The fast period must be shorter than the slow one', path: ['fast'] });

interface MacdState {
  readonly slow: Smoothing;
  readonly fast: number | null;
  readonly signal: Smoothing;
}

/**
 * MACD as TA-Lib computes it: both averages start at the bar where the slow one is seeded (the fast
 * one with the mean of its last `fast` inputs there), the signal line is an EMA of the MACD line
 * seeded the same way. First value at bar `slow + signal - 1`.
 */
export const macd: IndicatorDefinition<z.infer<typeof macdParams>, MacdState, 'macd' | 'signal' | 'histogram'> = {
  type: 'macd',
  params: macdParams,
  outputs: ['macd', 'signal', 'histogram'],
  warmup: (p) => p.slow + p.signal - 1,
  init: () => ({ slow: EMPTY_SMOOTHING, fast: null, signal: EMPTY_SMOOTHING }),
  update: (p, s, bar) => {
    const input = sourceValue(bar, p.source);
    const slow = smooth(s.slow, input, p.slow, emaRecurrence);
    if (slow.value === null) return { state: { ...s, slow }, value: null };
    const fast = s.fast === null ? mean([...s.slow.seed, input].slice(-p.fast)) : emaRecurrence(s.fast, input, p.fast);
    const line = fast - slow.value;
    const signal = smooth(s.signal, line, p.signal, emaRecurrence);
    const state = { slow, fast, signal };
    if (signal.value === null) return { state, value: null };
    return { state, value: { macd: line, signal: signal.value, histogram: line - signal.value } };
  },
};

const rocParams = z.strictObject({ period: periodSchema.default(10), source: priceSourceSchema.default('close') });

interface RocState {
  readonly window: readonly number[];
}

/** Change over `period` bars, in percent: (now / then − 1) × 100; 0 if the older value is 0 (as TA-Lib). */
export const roc: IndicatorDefinition<z.infer<typeof rocParams>, RocState, 'value'> = {
  type: 'roc',
  params: rocParams,
  outputs: ['value'],
  warmup: (p) => p.period + 1,
  init: () => ({ window: [] }),
  update: (p, s, bar) => {
    const input = sourceValue(bar, p.source);
    const window = pushWindow(s.window, input, p.period + 1);
    const then = window[0];
    if (window.length <= p.period || then === undefined) return { state: { window }, value: null };
    return { state: { window }, value: { value: then === 0 ? 0 : (input / then - 1) * 100 } };
  },
};
