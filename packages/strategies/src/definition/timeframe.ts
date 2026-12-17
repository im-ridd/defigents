import { z } from 'zod';

/** The candle intervals a bot decides on (ADR 0044): it acts when a candle of its timeframe closes. */
export const TIMEFRAMES = ['15m', '1h', '4h', '1d'] as const;
export type Timeframe = (typeof TIMEFRAMES)[number];

export const timeframeSchema = z.enum(TIMEFRAMES);

const MINUTE = 60_000;

const DURATION: Readonly<Record<Timeframe, number>> = {
  '15m': 15 * MINUTE,
  '1h': 60 * MINUTE,
  '4h': 240 * MINUTE,
  '1d': 1440 * MINUTE,
};

/** Length of one candle, in milliseconds. */
export function timeframeMs(timeframe: Timeframe): number {
  return DURATION[timeframe];
}

/**
 * Whether `filter` can serve as the higher timeframe of `main`: longer, and made of a whole number
 * of its candles (so the filter candle closes with one of the main ones).
 */
export function isHigherTimeframe(main: Timeframe, filter: Timeframe): boolean {
  const ratio = timeframeMs(filter) / timeframeMs(main);
  return ratio > 1 && Number.isInteger(ratio);
}

/** Start of the candle of `timeframe` that contains `time` (candles are aligned to UTC midnight). */
export function candleStart(time: number, timeframe: Timeframe): number {
  const length = timeframeMs(timeframe);
  return Math.floor(time / length) * length;
}
