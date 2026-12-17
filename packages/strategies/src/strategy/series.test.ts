import { describe, expect, it } from 'vitest';
import type { Bar } from '../indicators/bar.ts';
import { compileStrategy } from './compile.ts';
import { advance, aggregate, initialSeries, type PartialCandle } from './series.ts';
import { crossDefinition, HOUR, START } from './strategy-fixtures.test-support.ts';

function fourHours(index: number, close: number, from = START): Bar {
  return { time: from + index * 4 * HOUR, open: close - 1, high: close + 2, low: close - 3, close, volume: 5 };
}

/** Feeds 4h candles to the aggregator; returns the daily candles that closed. */
function days(bars: readonly Bar[]): Bar[] {
  let partial: PartialCandle | null = null;
  const closed: Bar[] = [];
  for (const bar of bars) {
    const step = aggregate(partial, bar, '4h', '1d');
    partial = step.partial;
    if (step.closed !== null) closed.push(step.closed);
  }
  return closed;
}

describe('the filter candles', () => {
  it('builds a daily candle from six 4h candles, closing with the last one', () => {
    const closes = [10, 12, 9, 15, 11, 13];
    expect(days(closes.map((c, i) => fourHours(i, c)))).toEqual([
      { time: START, open: 9, high: 17, low: 6, close: 13, volume: 30 },
    ]);
    expect(days(closes.slice(0, 5).map((c, i) => fourHours(i, c)))).toEqual([]);
  });

  it('drops the first day when it starts in the middle', () => {
    const late = [3, 4, 5, 6, 7, 8, 9, 10, 11].map((i) => fourHours(i, 100 + i));
    const closed = days(late);
    expect(closed).toHaveLength(1);
    expect(closed[0]?.time).toBe(START + 24 * HOUR);
    expect(closed[0]?.close).toBe(111);
  });

  it('updates the filter indicators only when a filter candle closes, and keeps their value until the next', () => {
    const compiled = compileStrategy(
      crossDefinition({
        timeframe: '4h',
        filterTimeframe: '1d',
        indicators: { ...crossDefinition().indicators, day: { type: 'sma', params: { period: 1 }, series: 'filter' } },
        entry: { long: { op: 'above', left: { bar: 'close', series: 'filter' }, right: { indicator: 'day' } } },
      }),
    );
    let series = initialSeries(compiled);
    const seen: (number | null | undefined)[][] = [];
    for (let i = 0; i < 8; i++) {
      const step = advance(compiled, series, fourHours(i, 100 + i));
      series = step.series;
      seen.push([step.values['day.value'], step.values['bar:filter.close']]);
    }
    expect(seen.slice(0, 5)).toEqual(Array.from({ length: 5 }, () => [undefined, null]));
    expect(seen.slice(5)).toEqual([
      [105, 105],
      [105, 105],
      [105, 105],
    ]);
  });
});
