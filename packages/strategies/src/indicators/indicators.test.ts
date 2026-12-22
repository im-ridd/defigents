import { describe, expect, it } from 'vitest';
import { DuplicateIndicatorError, InvalidIndicatorParamsError, UnknownIndicatorError } from '../errors.ts';
import { barSchema, sourceValue, type Bar } from './bar.ts';
import { indicatorSeries } from './indicator.ts';
import { MAX_PERIOD, sma } from './moving-averages.ts';
import { defaultIndicators, IndicatorRegistry } from './registry.ts';
import { sessionStart } from './vwap.ts';

const HOUR = 3_600_000;
const MONDAY = Date.UTC(2026, 11, 14); // Monday 14 December 2026, 00:00 UTC

function bar(close: number, time = 0, volume = 1): Bar {
  return { time, open: close, high: close + 1, low: close - 1, close, volume };
}

function closes(values: readonly number[]): Bar[] {
  return values.map((v, i) => bar(v, i * HOUR));
}

const registry = defaultIndicators();

function series(type: string, params: unknown, bars: readonly Bar[]): (number | null)[] {
  return indicatorSeries(registry.create({ type, params }), bars).map((v) => v?.value ?? null);
}

describe('the registry', () => {
  it('lists the indicators of Agents 4', () => {
    expect(registry.types().sort((a, b) => a.localeCompare(b))).toEqual([
      'atr',
      'bollinger',
      'donchian',
      'ema',
      'macd',
      'roc',
      'rsi',
      'sma',
      'supertrend',
      'swing-levels',
      'volume-sma',
      'vwap',
      'wma',
    ]);
    expect(registry.outputs('macd')).toEqual(['macd', 'signal', 'histogram']);
  });

  it('fills the defaults and computes the warm-up', () => {
    expect(registry.create({ type: 'rsi' }).warmup).toBe(15);
    expect(registry.create({ type: 'macd' }).warmup).toBe(34);
    expect(registry.create({ type: 'atr', params: { period: 3 } }).warmup).toBe(4);
  });

  it('refuses unknown types, misspelt or out-of-bounds parameters', () => {
    expect(() => registry.create({ type: 'ichimoku' })).toThrow(UnknownIndicatorError);
    expect(() => registry.outputs('ichimoku')).toThrow(UnknownIndicatorError);
    expect(() => registry.create({ type: 'sma' })).toThrow(InvalidIndicatorParamsError);
    expect(() => registry.create({ type: 'sma', params: { period: 20, sorce: 'close' } })).toThrow(
      InvalidIndicatorParamsError,
    );
    expect(() => registry.create({ type: 'sma', params: { period: MAX_PERIOD + 1 } })).toThrow(
      InvalidIndicatorParamsError,
    );
    expect(() => registry.create({ type: 'ema', params: { period: 2.5 } })).toThrow(InvalidIndicatorParamsError);
    expect(() => registry.create({ type: 'macd', params: { fast: 26, slow: 12 } })).toThrow(/fast period/);
  });

  it('refuses two indicators of the same type', () => {
    expect(() => new IndicatorRegistry().register(sma).register(sma)).toThrow(DuplicateIndicatorError);
  });
});

describe('bars', () => {
  it('reads the usual price sources', () => {
    const b: Bar = { time: 0, open: 10, high: 14, low: 8, close: 12, volume: 5 };
    expect(sourceValue(b, 'hl2')).toBe(11);
    expect(sourceValue(b, 'hlc3')).toBeCloseTo(34 / 3, 12);
    expect(sourceValue(b, 'ohlc4')).toBe(11);
    expect(sourceValue(b, 'volume')).toBe(5);
  });

  it('refuses a bar whose range does not contain open and close', () => {
    expect(barSchema.safeParse({ time: 0, open: 10, high: 11, low: 9, close: 12, volume: 1 }).success).toBe(false);
    expect(barSchema.safeParse({ time: 0, open: 10, high: 11, low: 9, close: 10, volume: -1 }).success).toBe(false);
    expect(barSchema.safeParse(bar(10)).success).toBe(true);
  });
});

describe('conventions the reference does not reach', () => {
  it('SMA and EMA on a short series, by hand', () => {
    expect(series('sma', { period: 3 }, closes([1, 2, 3, 4]))).toEqual([null, null, 2, 3]);
    // EMA(3): seeded with the mean of the first three (2), then k = 0.5.
    expect(series('ema', { period: 3 }, closes([1, 2, 3, 4]))).toEqual([null, null, 2, 3]);
    expect(series('wma', { period: 3 }, closes([1, 2, 3]))).toEqual([null, null, (1 + 4 + 9) / 6]);
  });

  it('RSI is 50 on a series that does not move, 100 on one that only rises', () => {
    expect(series('rsi', { period: 3 }, closes([5, 5, 5, 5, 5])).slice(3)).toEqual([50, 50]);
    expect(series('rsi', { period: 3 }, closes([1, 2, 3, 4, 5])).slice(3)).toEqual([100, 100]);
  });

  it('ROC is 0 when the older value is 0', () => {
    const bars = [bar(1, 0, 0), bar(1, HOUR, 5)];
    expect(series('roc', { period: 1, source: 'volume' }, bars)).toEqual([null, 0]);
  });

  it('VWAP restarts with each UTC day, or each week from Monday', () => {
    const sunday = MONDAY - 12 * HOUR;
    const bars = [bar(10, sunday, 1), bar(20, sunday + HOUR, 1), bar(30, MONDAY, 1), bar(40, MONDAY + HOUR, 3)];
    expect(series('vwap', { anchor: 'day' }, bars)).toEqual([10, 15, 30, 37.5]);
    expect(series('vwap', { anchor: 'week' }, bars)).toEqual([10, 15, 30, 37.5]);
    const midWeek = [bar(10, MONDAY + 24 * HOUR, 1), bar(20, MONDAY + 48 * HOUR, 1)];
    expect(series('vwap', { anchor: 'week' }, midWeek)).toEqual([10, 15]);
    expect(sessionStart(MONDAY + 6 * 24 * HOUR + 23 * HOUR, 'week')).toBe(MONDAY);
  });

  it('VWAP has no value before the session trades', () => {
    expect(series('vwap', {}, [bar(10, MONDAY, 0), bar(20, MONDAY + HOUR, 2)])).toEqual([null, 20]);
  });

  it('Donchian includes the current bar', () => {
    const values = indicatorSeries(registry.create({ type: 'donchian', params: { period: 2 } }), closes([5, 9, 7]));
    expect(values).toEqual([null, { upper: 10, middle: 7, lower: 4 }, { upper: 10, middle: 8, lower: 6 }]);
  });

  it('Donchian can leave the current bar out, so a close may break the channel', () => {
    const before = registry.create({ type: 'donchian', params: { period: 2, excludeCurrent: true } });
    expect(before.warmup).toBe(3);
    expect(indicatorSeries(before, closes([5, 9, 7, 20]))).toEqual([
      null,
      null,
      { upper: 10, middle: 7, lower: 4 },
      { upper: 10, middle: 8, lower: 6 },
    ]);
  });
});
