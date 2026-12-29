import { describe, expect, it } from 'vitest';
import type { Condition, Operand } from './condition.ts';
import { conditionSchema } from './condition.ts';
import { ConditionCompiler, conditionLookback, type ConditionInputs, type OperandRef } from './evaluate.ts';

/** Indicators are their own keys here; bars are `bar.<source>`. */
function resolve(operand: Operand): OperandRef {
  if ('value' in operand) return { constant: operand.value };
  if ('indicator' in operand) return { key: operand.indicator };
  return { key: `bar.${operand.bar}` };
}

const NO_REGIME = { market: null, btc: null } as const;

function inputs(
  values: Record<string, number | null>,
  previous: Record<string, number | null> = {},
  regimes: ConditionInputs['regimes'] = NO_REGIME,
  btcSwings: ConditionInputs['btcSwings'] = null,
): ConditionInputs {
  return { values, previous, regimes, btcSwings };
}

const fast: Operand = { indicator: 'fast' };
const slow: Operand = { indicator: 'slow' };

function compiled(condition: Condition) {
  const compiler = new ConditionCompiler(resolve);
  return { evaluate: compiler.compile(conditionSchema.parse(condition)), compiler };
}

describe('conditions', () => {
  it('compares two values, and is false while one is unknown', () => {
    const { evaluate } = compiled({ op: 'above', left: fast, right: { value: 70 } });
    expect(evaluate(inputs({ fast: 71 }), [])).toBe(true);
    expect(evaluate(inputs({ fast: 70 }), [])).toBe(false);
    expect(evaluate(inputs({ fast: null }), [])).toBe(false);
    expect(compiled({ op: 'below', left: fast, right: slow }).evaluate(inputs({ fast: 1, slow: 2 }), [])).toBe(true);
  });

  it('sees a crossing only at the bar where it happens, touching counting as the side before', () => {
    const { evaluate } = compiled({ op: 'crosses-above', left: fast, right: slow });
    expect(evaluate(inputs({ fast: 11, slow: 10 }, { fast: 9, slow: 10 }), [])).toBe(true);
    expect(evaluate(inputs({ fast: 11, slow: 10 }, { fast: 10, slow: 10 }), [])).toBe(true);
    expect(evaluate(inputs({ fast: 12, slow: 10 }, { fast: 11, slow: 10 }), [])).toBe(false);
    expect(evaluate(inputs({ fast: 11, slow: 10 }, { fast: null, slow: 10 }), [])).toBe(false);
    expect(evaluate(inputs({ fast: 11, slow: 10 }), [])).toBe(false);
    const below = compiled({ op: 'crosses-below', left: fast, right: { value: 30 } }).evaluate;
    expect(below(inputs({ fast: 29 }, { fast: 31 }), [])).toBe(true);
  });

  it('holds "for N bars" only after N bars in a row, and starts again after a break', () => {
    const { evaluate, compiler } = compiled({
      op: 'for',
      bars: 3,
      condition: { op: 'above', left: fast, right: slow },
    });
    expect(compiler.counters).toBe(1);
    const counters = [0];
    const series = [2, 2, 2, 2, 0, 2, 2, 2].map((f) => evaluate(inputs({ fast: f, slow: 1 }), counters));
    expect(series).toEqual([false, false, true, true, false, false, false, true]);
  });

  it('runs every part of and / or, so the counters inside stay right', () => {
    const { evaluate, compiler } = compiled({
      op: 'and',
      conditions: [
        { op: 'above', left: { indicator: 'gate' }, right: { value: 0 } },
        { op: 'for', bars: 2, condition: { op: 'above', left: fast, right: slow } },
      ],
    });
    const counters = Array.from({ length: compiler.counters }, () => 0);
    expect(evaluate(inputs({ gate: -1, fast: 2, slow: 1 }), counters)).toBe(false);
    // The first part was false, but the run of the second still counted that bar.
    expect(evaluate(inputs({ gate: 1, fast: 2, slow: 1 }), counters)).toBe(true);
    const or = compiled({
      op: 'or',
      conditions: [
        { op: 'above', left: fast, right: slow },
        { op: 'not', condition: { op: 'above', left: fast, right: slow } },
      ],
    });
    expect(or.evaluate(inputs({ fast: 1, slow: 2 }), [])).toBe(true);
  });

  it('reads the regime of the market or of Bitcoin, false while unknown', () => {
    const { evaluate } = compiled({ op: 'regime', is: ['bull', 'range'] });
    expect(evaluate(inputs({}, {}, { market: 'range', btc: 'bear' }), [])).toBe(true);
    expect(evaluate(inputs({}, {}, { market: 'bear', btc: 'bull' }), [])).toBe(false);
    expect(evaluate(inputs({}, {}, NO_REGIME), [])).toBe(false);
    const btc = compiled({ op: 'regime', of: 'btc', is: ['bull'] }).evaluate;
    expect(btc(inputs({}, {}, { market: 'bear', btc: 'bull' }), [])).toBe(true);
  });

  it('reads the swings of Bitcoin, false while unknown', () => {
    const { evaluate } = compiled({ op: 'btc-swings', is: 'calm' });
    const told = (swings: ConditionInputs['btcSwings']) => evaluate(inputs({}, {}, NO_REGIME, swings), []);
    expect([told('calm'), told('agitated'), told(null)]).toEqual([true, false, false]);
    expect(conditionLookback({ op: 'btc-swings', is: 'calm' })).toBe(0);
    expect(conditionSchema.safeParse({ op: 'btc-swings', is: 'sleepy' }).success).toBe(false);
  });

  it('gathers the keys it reads and the bars it looks back', () => {
    const condition: Condition = {
      op: 'and',
      conditions: [
        { op: 'crosses-above', left: fast, right: slow },
        {
          op: 'for',
          bars: 4,
          condition: { op: 'not', condition: { op: 'below', left: { bar: 'close' }, right: { value: 1 } } },
        },
      ],
    };
    const { compiler } = compiled(condition);
    expect([...compiler.keys].sort((a, b) => a.localeCompare(b))).toEqual(['bar.close', 'fast', 'slow']);
    expect(conditionLookback(condition)).toBe(3);
    expect(conditionLookback({ op: 'for', bars: 2, condition: { op: 'crosses-below', left: fast, right: slow } })).toBe(
      2,
    );
  });

  it('refuses malformed conditions', () => {
    expect(conditionSchema.safeParse({ op: 'above', left: fast }).success).toBe(false);
    expect(conditionSchema.safeParse({ op: 'for', bars: 1, condition: { op: 'regime', is: ['bull'] } }).success).toBe(
      false,
    );
    expect(conditionSchema.safeParse({ op: 'and', conditions: [] }).success).toBe(false);
    expect(conditionSchema.safeParse({ op: 'above', left: { indicator: 'Fast' }, right: slow }).success).toBe(false);
    expect(conditionSchema.safeParse({ op: 'regime', is: ['moon'] }).success).toBe(false);
  });
});
