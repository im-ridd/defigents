import { z } from 'zod';
import { priceSourceSchema, sourceValue } from './bar.ts';
import type { IndicatorDefinition } from './indicator.ts';
import { mean, pushWindow } from './math.ts';
import { periodSchema } from './moving-averages.ts';

type Band = 'upper' | 'middle' | 'lower';

const bollingerParams = z.strictObject({
  period: periodSchema.min(2).default(20),
  /** Standard deviations between the middle line and each band. */
  multiplier: z.number().positive().max(10).default(2),
  source: priceSourceSchema.default('close'),
});

interface BollingerState {
  readonly window: readonly number[];
}

/**
 * Bollinger bands: SMA of the window ± multiplier × its population standard deviation (as TA-Lib),
 * computed from the window itself rather than from running sums, which lose digits at high prices.
 */
export const bollinger: IndicatorDefinition<z.infer<typeof bollingerParams>, BollingerState, Band> = {
  type: 'bollinger',
  params: bollingerParams,
  outputs: ['upper', 'middle', 'lower'],
  warmup: (p) => p.period,
  init: () => ({ window: [] }),
  update: (p, s, bar) => {
    const window = pushWindow(s.window, sourceValue(bar, p.source), p.period);
    if (window.length < p.period) return { state: { window }, value: null };
    const middle = mean(window);
    const variance = mean(window.map((v) => (v - middle) ** 2));
    const width = p.multiplier * Math.sqrt(variance);
    return { state: { window }, value: { upper: middle + width, middle, lower: middle - width } };
  },
};

const donchianParams = z.strictObject({
  period: periodSchema.default(20),
  /** The channel of the bars before this one: a close can be outside it (a breakout). */
  excludeCurrent: z.boolean().default(false),
});

interface DonchianState {
  readonly highs: readonly number[];
  readonly lows: readonly number[];
}

/**
 * Donchian channel: highest high and lowest low of the last `period` bars, this one included unless
 * `excludeCurrent` (a breakout compares the close with the channel of the bars before).
 */
export const donchian: IndicatorDefinition<z.infer<typeof donchianParams>, DonchianState, Band> = {
  type: 'donchian',
  params: donchianParams,
  outputs: ['upper', 'middle', 'lower'],
  warmup: (p) => p.period + (p.excludeCurrent ? 1 : 0),
  init: () => ({ highs: [], lows: [] }),
  update: (p, s, bar) => {
    const highs = pushWindow(s.highs, bar.high, p.period);
    const lows = pushWindow(s.lows, bar.low, p.period);
    const state = { highs, lows };
    const channel = p.excludeCurrent ? s : state;
    if (channel.highs.length < p.period) return { state, value: null };
    const upper = Math.max(...channel.highs);
    const lower = Math.min(...channel.lows);
    return { state, value: { upper, middle: (upper + lower) / 2, lower } };
  },
};
