import { describe, expect, it } from 'vitest';
import type { StrategyDefinitionInput } from '../definition/schema.ts';
import { InvalidIndicatorParamsError, InvalidStrategyError, UnknownIndicatorError } from '../errors.ts';
import { compileStrategy } from './compile.ts';
import { crossDefinition } from './strategy-fixtures.test-support.ts';

/** A trend follower on 4h candles with a daily filter, close to the first curated strategy (ADR 0044). */
const TREND: StrategyDefinitionInput = {
  ...crossDefinition(),
  id: 'trend-4h',
  timeframe: '4h',
  filterTimeframe: '1d',
  indicators: {
    fast: { type: 'ema', params: { period: 20 } },
    slow: { type: 'ema', params: { period: 50 } },
    atr: { type: 'atr', params: { period: 14 } },
    trend: { type: 'ema', params: { period: 50 }, series: 'filter' },
  },
  entry: {
    long: {
      op: 'and',
      conditions: [
        { op: 'crosses-above', left: { indicator: 'fast' }, right: { indicator: 'slow' } },
        { op: 'above', left: { bar: 'close', series: 'filter' }, right: { indicator: 'trend' } },
        { op: 'regime', is: ['bull', 'range'] },
      ],
    },
  },
  exit: {},
  exits: {
    stop: { indicator: 'atr', multiple: 2 },
    trailing: { distance: { indicator: 'atr', multiple: 3 }, activateAfter: { r: 1 } },
    breakeven: { after: { r: 1 } },
    timeExit: { bars: 120 },
  },
};

function fails(definition: unknown, error: new (...args: never[]) => Error, message?: RegExp): void {
  let thrown: unknown;
  try {
    compileStrategy(definition);
  } catch (e) {
    thrown = e;
  }
  expect(thrown).toBeInstanceOf(error);
  if (message !== undefined) expect((thrown as Error).message).toMatch(message);
}

describe('compiling a strategy', () => {
  it('fills the defaults and resolves every reference', () => {
    const compiled = compileStrategy(crossDefinition());
    expect(compiled.definition.execution).toEqual({ slippageBps: 100, triggerSlippageBps: 500 });
    expect(compiled.definition.protections.maxOrdersPerMinute).toBe(6);
    expect(compiled.indicators.map((i) => [i.name, i.series])).toEqual([
      ['fast', 'main'],
      ['slow', 'main'],
      ['atr', 'main'],
    ]);
    expect([...compiled.keys].sort((a, b) => a.localeCompare(b))).toEqual([
      'atr.value',
      'bar:main.close',
      'fast.value',
      'slow.value',
    ]);
    expect(compiled.counters).toBe(0);
  });

  it('counts the warm-up across the filter timeframe', () => {
    const compiled = compileStrategy(TREND);
    // The daily EMA(50) needs 50 whole days: 300 candles of 4h, plus up to 5 to reach the first midnight;
    // one more for the crossing.
    expect(compiled.warmupBars).toBe(50 * 6 + 5 + 1);
    expect(compiled.keys).toContain('bar:filter.close');
    expect(compiled.keys).toContain('trend.value');
  });

  it('refuses references to what the definition does not have', () => {
    const base = crossDefinition();
    fails(
      { ...base, entry: { long: { op: 'above', left: { indicator: 'missing' }, right: { value: 1 } } } },
      InvalidStrategyError,
      /No indicator named "missing"/,
    );
    fails(
      {
        ...base,
        indicators: { ...base.indicators, macd: { type: 'macd' } },
        entry: { long: { op: 'above', left: { indicator: 'macd' }, right: { value: 0 } } },
      },
      InvalidStrategyError,
      /macd, signal, histogram/,
    );
    fails({ ...base, exits: { stop: { indicator: 'atr', output: 'upper', multiple: 2 } } }, InvalidStrategyError);
    fails(
      { ...base, entry: { long: { op: 'above', left: { bar: 'close', series: 'filter' }, right: { value: 1 } } } },
      InvalidStrategyError,
      /filter timeframe/,
    );
    fails(
      { ...base, indicators: { ...base.indicators, day: { type: 'sma', params: { period: 5 }, series: 'filter' } } },
      InvalidStrategyError,
    );
  });

  it('refuses indicators the registry does not know, or with parameters out of bounds', () => {
    const base = crossDefinition();
    fails({ ...base, indicators: { ...base.indicators, odd: { type: 'ichimoku' } } }, UnknownIndicatorError);
    fails(
      { ...base, indicators: { ...base.indicators, fast: { type: 'sma', params: { period: 0 } } } },
      InvalidIndicatorParamsError,
    );
    fails(
      { ...base, indicators: { ...base.indicators, fast: { type: 'sma', params: { length: 2 } } } },
      InvalidIndicatorParamsError,
    );
  });

  it('refuses definitions that do not hold together', () => {
    const base = crossDefinition();
    fails({ ...base, filterTimeframe: '1h' }, InvalidStrategyError, /filter timeframe/);
    fails({ ...base, timeframe: '1d', filterTimeframe: '4h' }, InvalidStrategyError);
    fails({ ...base, entry: {} }, InvalidStrategyError, /at least one entry/);
    fails(
      {
        ...base,
        exits: {
          stop: { bps: 200 },
          takeProfits: [
            { at: { r: 1 }, percent: 50 },
            { at: { r: 2 }, percent: 40 },
          ],
        },
      },
      InvalidStrategyError,
      /add up to 100/,
    );
    fails({ ...base, exits: { stop: { bps: 200 }, timeExit: { bars: 721 } } }, InvalidStrategyError, /30 days/);
    fails({ ...base, exits: { stop: { bps: 200 }, trailing: { distance: { bps: 5 } } } }, InvalidStrategyError);
    fails({ ...base, leverage: 2 }, InvalidStrategyError, /leverage/);
    fails({ ...base, exits: { takeProfits: [{ at: { r: 1 }, percent: 100 }] } }, InvalidStrategyError);
    fails({ ...base, sizing: { kind: 'fixed', notional: '-5' } }, InvalidStrategyError);
    fails({ ...base, venue: 'binance' }, InvalidStrategyError);
    fails({ ...base, colour: 'blue' }, InvalidStrategyError);
    fails(
      { ...base, entry: { long: base.entry.long }, params: { ...base.params, sides: { default: 'short' } } },
      InvalidStrategyError,
      /no entry condition/,
    );
  });
});
