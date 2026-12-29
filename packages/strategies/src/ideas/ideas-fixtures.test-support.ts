import { decimal } from '@defigents/core';
import type { Bar } from '../indicators/bar.ts';
import { BtcSwings } from '../market/btc-swings.ts';

const DAY = 86_400_000;
/** Where the candles of the tests start: after enough days for Bitcoin's swings to be known. */
export const START = Date.UTC(2022, 0, 1);

/** A fixed sequence that looks random, between -1 and 1. */
export function noise(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 48_271) % 2_147_483_647;
    return state / 1_073_741_823 - 1;
  };
}

/** Bitcoin's swings over two years before `START` and the hundred days after it, calm or agitated by then. */
export function swingsThat(state: 'calm' | 'agitated'): BtcSwings {
  const next = noise(7);
  const last = state === 'calm' ? 0.005 : 0.05;
  let price = 10_000;
  const days = Array.from({ length: 830 }, (_, i) => {
    price *= Math.exp((i < 690 ? 0.02 : last) * next());
    return { start: new Date(START + (i - 730) * DAY), close: decimal(price.toFixed(4)) };
  });
  return new BtcSwings(days);
}

/** Candles through some closes, each opening at the close before, with a little room above and below. */
export function barsThrough(closes: readonly number[], length: number, room = 0.001): Bar[] {
  return closes.map((close, i) => {
    const open = closes[i - 1] ?? close;
    return {
      time: START + i * length,
      open,
      high: Math.max(open, close) * (1 + room),
      low: Math.min(open, close) * (1 - room),
      close,
      volume: 10,
    };
  });
}

/** Up and down between two prices, `half` candles each way, starting from the bottom. */
export function sideways(count: number, bottom: number, top: number, half = 12): number[] {
  return Array.from({ length: count }, (_, i) => {
    const step = i % (2 * half);
    return bottom + ((top - bottom) * (step <= half ? step : 2 * half - step)) / half;
  });
}

/** The same candles seen upside down: every rise is the same fall. */
export const upsideDown = (bars: readonly Bar[]): Bar[] =>
  bars.map((b) => ({ ...b, open: 1e4 / b.open, high: 1e4 / b.low, low: 1e4 / b.high, close: 1e4 / b.close }));
