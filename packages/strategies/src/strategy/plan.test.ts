import { describe, expect, it } from 'vitest';
import { parseBotParams } from '../definition/params.ts';
import type { StrategyDefinitionInput } from '../definition/schema.ts';
import type { SwingsState } from '../market/btc-swings.ts';
import { compileStrategy } from './compile.ts';
import { strategyPlan } from './plan.ts';
import { bindStrategy } from './step.ts';
import { barEvent, BTC_PERP, crossDefinition } from './strategy-fixtures.test-support.ts';

const CHANNEL: Partial<StrategyDefinitionInput> = {
  filterTimeframe: '4h',
  indicators: {
    range: { type: 'donchian', params: { period: 3, excludeCurrent: true } },
    trend: { type: 'sma', params: { period: 1 }, series: 'filter' },
    atr: { type: 'atr', params: { period: 2 } },
  },
  entry: {
    long: {
      op: 'and',
      conditions: [
        { op: 'above', left: { bar: 'close' }, right: { indicator: 'range', output: 'upper' } },
        { op: 'above', left: { bar: 'close', series: 'filter' }, right: { value: 100 } },
      ],
    },
    short: {
      op: 'and',
      conditions: [
        { op: 'below', left: { bar: 'close' }, right: { indicator: 'range', output: 'lower' } },
        { op: 'below', left: { bar: 'close', series: 'filter' }, right: { value: 100 } },
      ],
    },
  },
  exit: { long: { op: 'below', left: { bar: 'close' }, right: { indicator: 'range', output: 'lower' } } },
};

function planAfter(
  closes: readonly number[],
  price: number,
  definition: Partial<StrategyDefinitionInput> = CHANNEL,
  btcSwings: SwingsState | null = null,
) {
  const compiled = compileStrategy(crossDefinition(definition));
  const params = parseBotParams(compiled.definition, { market: 'BTC', budget: '1000' });
  const bot = bindStrategy(compiled, { params, instrument: BTC_PERP, bot: null });
  let state = bot.init();
  closes.forEach((close, i) => {
    state = bot.step(state, barEvent(i, close)).state;
  });
  return strategyPlan(compiled, state, price, btcSwings);
}

describe('the plan of a strategy', () => {
  it('gives the prices the next close must pass, counting the candle that just closed', () => {
    // Highs and lows are one above and below the closes: the last three bars are 103, 110 and 104.
    expect(planAfter([101, 102, 103, 110, 104], 105)).toEqual({
      long: { price: 111, clear: true, waitsForBtc: null },
      short: { price: 102, clear: false, waitsForBtc: null },
      exitLong: 102,
      exitShort: null,
    });
  });

  it('has no price for an entry on averages crossing, and nothing during the warm-up', () => {
    expect(planAfter([100, 100, 100, 100, 100], 100, {})).toMatchObject({
      long: { price: null, clear: true, waitsForBtc: null },
      short: { price: null, clear: true, waitsForBtc: null },
    });
    expect(planAfter([101, 102], 102)).toBeNull();
    expect(planAfter([], 102)).toBeNull();
  });

  it('does not say whether a condition it cannot read now holds', () => {
    const plan = planAfter([101, 102, 103, 110, 104], 105, {
      ...CHANNEL,
      entry: { long: { op: 'regime', is: ['bull'] } },
    });
    expect(plan).toMatchObject({ long: { price: null, clear: null }, short: null });
  });

  it('says whether Bitcoin is calm as the entry asks, when it is told', () => {
    const calmOnly = { ...CHANNEL, entry: { long: { op: 'btc-swings', is: 'calm' } } } as const;
    const long = (swings: SwingsState | null) => planAfter([101, 102, 103, 110, 104], 105, calmOnly, swings)?.long;
    expect(long('calm')).toEqual({ price: null, clear: true, waitsForBtc: null });
    expect(long('agitated')).toEqual({ price: null, clear: false, waitsForBtc: 'calm' });
    expect(long(null)).toEqual({ price: null, clear: null, waitsForBtc: 'calm' });
  });
});
