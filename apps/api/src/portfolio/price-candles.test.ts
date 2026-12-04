import { decimal } from '@defigents/core';
import { describe, expect, it } from 'vitest';
import { toCandles, withReadings } from './price-candles.ts';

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

describe('withReadings', () => {
  const at = (hour: number | null, source: string) => ({
    bucketStart: hour === null ? null : new Date(Date.UTC(2026, 11, 2, hour)),
    source,
  });

  it("uses the provider's candles, and our readings in the buckets they leave empty", () => {
    const merged = withReadings(
      [at(3, 'exchange'), at(5, 'exchange')],
      [at(null, 'ours'), at(1, 'ours'), at(3, 'ours'), at(4, 'ours'), at(5, 'ours')],
    );
    expect(merged.map((r) => [r.bucketStart?.getUTCHours() ?? null, r.source])).toEqual([
      [null, 'ours'],
      [1, 'ours'],
      [3, 'exchange'],
      [4, 'ours'],
      [5, 'exchange'],
    ]);
  });

  it('keeps our readings alone for an asset not charted yet, and the candle before the window when there is one', () => {
    expect(withReadings([], [at(1, 'ours')]).map((r) => r.source)).toEqual(['ours']);
    expect(withReadings([at(null, 'exchange'), at(0, 'exchange')], [at(null, 'ours')]).map((r) => r.source)).toEqual([
      'exchange',
      'exchange',
    ]);
  });
});
