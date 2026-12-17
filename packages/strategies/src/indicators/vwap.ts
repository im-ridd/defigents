import { z } from 'zod';
import type { IndicatorDefinition } from './indicator.ts';

const DAY_MS = 86_400_000;
const WEEK_MS = 7 * DAY_MS;
/** 1970-01-01 was a Thursday: the first Monday came four days later. */
const FIRST_MONDAY_MS = 4 * DAY_MS;

const vwapParams = z.strictObject({
  /** The session the average restarts with, in UTC: each day, or each week from Monday. */
  anchor: z.enum(['day', 'week']).default('day'),
});

interface VwapState {
  readonly session: number | null;
  readonly priceVolume: number;
  readonly volume: number;
}

export function sessionStart(time: number, anchor: 'day' | 'week'): number {
  if (anchor === 'day') return Math.floor(time / DAY_MS) * DAY_MS;
  return Math.floor((time - FIRST_MONDAY_MS) / WEEK_MS) * WEEK_MS + FIRST_MONDAY_MS;
}

/**
 * Volume-weighted average price of the session so far, on the typical price (high + low + close) / 3.
 * A candle belongs to the session its start falls in. No value until the session has traded volume.
 */
export const vwap: IndicatorDefinition<z.infer<typeof vwapParams>, VwapState, 'value'> = {
  type: 'vwap',
  params: vwapParams,
  outputs: ['value'],
  warmup: () => 1,
  init: () => ({ session: null, priceVolume: 0, volume: 0 }),
  update: (p, s, bar) => {
    const session = sessionStart(bar.time, p.anchor);
    const carried = session === s.session ? s : { session, priceVolume: 0, volume: 0 };
    const typical = (bar.high + bar.low + bar.close) / 3;
    const state = {
      session,
      priceVolume: carried.priceVolume + typical * bar.volume,
      volume: carried.volume + bar.volume,
    };
    return { state, value: state.volume > 0 ? { value: state.priceVolume / state.volume } : null };
  },
};
