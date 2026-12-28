import type { Bar } from '@defigents/strategies';

export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

/** The candles the test shows, with their length. Shorter than the ones a bot decides on, too. */
export const TIMEFRAMES = { '5m': 5 * MINUTE, '15m': 15 * MINUTE, '1h': HOUR, '4h': 4 * HOUR, '1d': DAY } as const;
export type Timeframe = keyof typeof TIMEFRAMES;
export const TIMEFRAME_NAMES = Object.keys(TIMEFRAMES) as Timeframe[];

/** The length of the candles a trade is followed on. */
export const BASE = TIMEFRAMES['5m'];

/** Longer candles from shorter ones. The last may still be forming: it holds only what the input holds. */
export function aggregate(bars: readonly Bar[], timeframe: Timeframe): Bar[] {
  const size = TIMEFRAMES[timeframe];
  const out: Bar[] = [];
  let open: { -readonly [K in keyof Bar]: Bar[K] } | undefined;
  for (const x of bars) {
    const time = Math.floor(x.time / size) * size;
    if (open?.time === time) {
      open.high = Math.max(open.high, x.high);
      open.low = Math.min(open.low, x.low);
      open.close = x.close;
      open.volume += x.volume;
    } else {
      open = { ...x, time };
      out.push(open);
    }
  }
  return out;
}
