import type { MarketCandle } from '@defigents/core';
import { z } from 'zod';

/**
 * One closed candle as the indicators read it (ADR 0044): plain double-precision numbers, the
 * exception of ADR 0040 limited to the indicators. Prices never leave this module as amounts; the
 * conversion from the venue's exact decimals happens where candles enter the strategy.
 */
export interface Bar {
  /** Start of the candle, in milliseconds since the epoch (UTC). */
  readonly time: number;
  readonly open: number;
  readonly high: number;
  readonly low: number;
  readonly close: number;
  /** Traded quantity, in the market's base unit. */
  readonly volume: number;
}

/**
 * A stored or streamed candle as the indicators read it (Agents 4-4): exact decimals become doubles
 * here, and only here.
 */
export function barOf(candle: MarketCandle): Bar {
  return {
    time: candle.start.getTime(),
    open: Number(candle.open),
    high: Number(candle.high),
    low: Number(candle.low),
    close: Number(candle.close),
    volume: Number(candle.volume),
  };
}

const price = z.number().positive();

export const barSchema = z
  .object({
    time: z.number().int().nonnegative(),
    open: price,
    high: price,
    low: price,
    close: price,
    volume: z.number().nonnegative(),
  })
  .refine((b) => b.low <= Math.min(b.open, b.close) && b.high >= Math.max(b.open, b.close), {
    message: 'Low and high must contain open and close',
  });

/** The value of a bar an indicator follows. `hl2`, `hlc3` and `ohlc4` are the usual averages. */
export const PRICE_SOURCES = ['open', 'high', 'low', 'close', 'hl2', 'hlc3', 'ohlc4', 'volume'] as const;
export type PriceSource = (typeof PRICE_SOURCES)[number];

export const priceSourceSchema = z.enum(PRICE_SOURCES);

export function sourceValue(bar: Bar, source: PriceSource): number {
  switch (source) {
    case 'open':
      return bar.open;
    case 'high':
      return bar.high;
    case 'low':
      return bar.low;
    case 'close':
      return bar.close;
    case 'volume':
      return bar.volume;
    case 'hl2':
      return (bar.high + bar.low) / 2;
    case 'hlc3':
      return (bar.high + bar.low + bar.close) / 3;
    case 'ohlc4':
      return (bar.open + bar.high + bar.low + bar.close) / 4;
  }
}
