import { decimal } from '@defigents/core';
import { describe, expect, it } from 'vitest';
import { toCandles } from './price-candles.ts';

const row = (bucket: number, open: string, high: string, low: string, close: string) => ({
  bucket,
  open: decimal(open),
  high: decimal(high),
  low: decimal(low),
  close: decimal(close),
});

describe('toCandles', () => {
  it('opens each candle at the previous close and keeps that open inside high and low', () => {
    const candles = toCandles(3, [
      row(-1, '9', '9', '9', '10'),
      row(0, '11', '12', '11', '11.5'),
      row(2, '8', '9', '7', '8.5'),
    ]);
    expect(candles).toEqual([
      { bucket: 0, open: '10', high: '12', low: '10', close: '11.5' },
      // No price in bucket 1: a flat candle at the last close.
      { bucket: 1, open: '11.5', high: '11.5', low: '11.5', close: '11.5' },
      { bucket: 2, open: '11.5', high: '11.5', low: '7', close: '8.5' },
    ]);
  });

  it('starts at the first bucket with a price', () => {
    expect(toCandles(3, [row(1, '2', '3', '1', '2.5')])).toEqual([
      { bucket: 1, open: '2', high: '3', low: '1', close: '2.5' },
      { bucket: 2, open: '2.5', high: '2.5', low: '2.5', close: '2.5' },
    ]);
  });
});
