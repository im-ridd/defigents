import { decimal } from '@defigents/core';
import { describe, expect, it } from 'vitest';
import { barOf, barSchema } from './bar.ts';

describe('bars from candles', () => {
  it('turns a candle of exact decimals into the bar the indicators read', () => {
    const bar = barOf({
      start: new Date('2026-12-17T08:00:00Z'),
      open: decimal('45295'),
      high: decimal('45320.5'),
      low: decimal('45182'),
      close: decimal('45216'),
      volume: decimal('194.55159'),
    });
    expect(bar).toEqual({
      time: Date.UTC(2026, 11, 17, 8),
      open: 45295,
      high: 45320.5,
      low: 45182,
      close: 45216,
      volume: 194.55159,
    });
    expect(barSchema.safeParse(bar).success).toBe(true);
  });
});
