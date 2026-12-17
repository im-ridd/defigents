import { z } from 'zod';
import type { Bar } from './bar.ts';
import type { IndicatorDefinition } from './indicator.ts';
import { EMPTY_SMOOTHING, smooth, wilderRecurrence, type Smoothing } from './math.ts';
import { periodSchema } from './moving-averages.ts';

interface AtrState {
  readonly previousClose: number | null;
  readonly average: Smoothing;
}

const EMPTY_ATR: AtrState = { previousClose: null, average: EMPTY_SMOOTHING };

function trueRange(bar: Bar, previousClose: number): number {
  return Math.max(bar.high - bar.low, Math.abs(previousClose - bar.high), Math.abs(previousClose - bar.low));
}

/** One ATR update; shared with the Supertrend, which runs on the ATR. */
function atrStep(period: number, state: AtrState, bar: Bar): { state: AtrState; value: number | null } {
  if (state.previousClose === null) return { state: { ...state, previousClose: bar.close }, value: null };
  const average = smooth(state.average, trueRange(bar, state.previousClose), period, wilderRecurrence);
  return { state: { previousClose: bar.close, average }, value: average.value };
}

const atrParams = z.strictObject({ period: periodSchema.default(14) });

/**
 * Average true range, Wilder's (as TA-Lib): the first bar has no true range (no close before it),
 * the average is seeded with the mean of the first `period` true ranges. First value at bar
 * `period + 1`.
 */
export const atr: IndicatorDefinition<z.infer<typeof atrParams>, AtrState, 'value'> = {
  type: 'atr',
  params: atrParams,
  outputs: ['value'],
  warmup: (p) => p.period + 1,
  init: () => EMPTY_ATR,
  update: (p, s, bar) => {
    const step = atrStep(p.period, s, bar);
    return { state: step.state, value: step.value === null ? null : { value: step.value } };
  },
};

const supertrendParams = z.strictObject({
  atrPeriod: periodSchema.default(10),
  multiplier: z.number().positive().max(20).default(3),
});

/** 1 while the trend is up (the line is under the price), −1 while it is down. */
type Direction = 1 | -1;

interface Trail {
  readonly upper: number;
  readonly lower: number;
  readonly direction: Direction;
}

interface SupertrendState {
  readonly atr: AtrState;
  readonly trail: Trail | null;
}

/** The bands only tighten while the price stays inside them; the trend flips when the close crosses the active one. */
function follow(previous: Trail, upper: number, lower: number, previousClose: number, close: number): Trail {
  const nextLower = lower > previous.lower || previousClose < previous.lower ? lower : previous.lower;
  const nextUpper = upper < previous.upper || previousClose > previous.upper ? upper : previous.upper;
  let direction: Direction;
  if (previous.direction === -1) direction = close > nextUpper ? 1 : -1;
  else direction = close < nextLower ? -1 : 1;
  return { upper: nextUpper, lower: nextLower, direction };
}

/**
 * Supertrend as TradingView's `ta.supertrend` (TA-Lib has none): bands at hl2 ± multiplier × ATR,
 * `value` is the lower band in an up trend and the upper one in a down trend. Like TradingView, the
 * first value starts in a down trend.
 */
export const supertrend: IndicatorDefinition<
  z.infer<typeof supertrendParams>,
  SupertrendState,
  'value' | 'direction'
> = {
  type: 'supertrend',
  params: supertrendParams,
  outputs: ['value', 'direction'],
  warmup: (p) => p.atrPeriod + 1,
  init: () => ({ atr: EMPTY_ATR, trail: null }),
  update: (p, s, bar) => {
    const step = atrStep(p.atrPeriod, s.atr, bar);
    if (step.value === null) return { state: { atr: step.state, trail: null }, value: null };
    const middle = (bar.high + bar.low) / 2;
    const upper = middle + p.multiplier * step.value;
    const lower = middle - p.multiplier * step.value;
    const trail =
      s.trail === null
        ? { upper, lower, direction: -1 as const }
        : follow(s.trail, upper, lower, s.atr.previousClose ?? bar.close, bar.close);
    const value = trail.direction === 1 ? trail.lower : trail.upper;
    return { state: { atr: step.state, trail }, value: { value, direction: trail.direction } };
  },
};
