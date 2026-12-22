import { describe, expect, it } from 'vitest';
import type { Bar } from './bar.ts';
import { indicatorSeries } from './indicator.ts';
import { defaultIndicators } from './registry.ts';

const HOUR = 3_600_000;

/** Bars that only touch their value: high, low and close alike. */
function bars(values: readonly number[]): Bar[] {
  return values.map((v, i) => ({ time: i * HOUR, open: v, high: v, low: v, close: v, volume: 1 }));
}

function levels(values: readonly number[], keep = 2) {
  return indicatorSeries(
    defaultIndicators().create({ type: 'swing-levels', params: { strength: 2, keep } }),
    bars(values),
  );
}

describe('swing levels', () => {
  it('gives the nearest turning points around the last close, each known only after the bars that confirm it', () => {
    // Highs at 20 and 16, a low at 10; warm-up: two windows of five bars and one more.
    const values = [12, 15, 20, 15, 12, 10, 12, 14, 16, 14, 13, 13, 17];
    const series = levels(values);
    expect(series.slice(0, 10)).toEqual(Array.from({ length: 10 }, () => null));
    // Bar 10 reads what the bars before it confirmed: the high at 16 needs one bar more.
    expect(series[10]).toEqual({ support: 10, resistance: 20 });
    expect(series[11]).toEqual({ support: 10, resistance: 16 });
    // The close at 17 is past the resistance it reads (16): a break.
    expect(series[12]).toEqual({ support: 10, resistance: 16 });
  });

  it('keeps only the latest turning points, and past all of them reads the extreme of the recent bars', () => {
    const rising = [5, 3, 1, 3, 5, 7, 9, 11, 13, 15, 17, 19];
    expect(levels(rising).at(-1)).toEqual({ support: 1, resistance: 17 });
    const twoLows = [...rising, 17, 15, 17, 19, 21];
    expect(levels(twoLows, 1).at(-1)?.support).toBe(15);
  });
});
