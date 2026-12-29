import type { Condition, MarketReadings, Operand } from './condition.ts';

/** An operand once the strategy resolved it: a value of the bar's snapshot, or a fixed number. */
export type OperandRef = { readonly key: string } | { readonly constant: number };

/** What the conditions read at one bar. */
export interface ConditionInputs extends MarketReadings {
  /** The snapshot of the bar: each operand's value, `null` while its indicator warms up. */
  readonly values: Readonly<Record<string, number | null>>;
  /** The snapshot of the bar before (empty at the first bar), for crossings. */
  readonly previous: Readonly<Record<string, number | null>>;
}

/**
 * A condition ready to evaluate. `counters` holds the run lengths of its `for` nodes between bars:
 * the evaluation updates them in place, so it must run at every bar (it never short-circuits).
 */
export type CompiledCondition = (inputs: ConditionInputs, counters: number[]) => boolean;

function read(ref: OperandRef, values: ConditionInputs['values']): number | null {
  return 'constant' in ref ? ref.constant : (values[ref.key] ?? null);
}

function compare(op: 'above' | 'below', left: number | null, right: number | null): boolean {
  if (left === null || right === null) return false;
  return op === 'above' ? left > right : left < right;
}

/**
 * Compiles the conditions of one strategy: it numbers their `for` nodes (the counters a bot keeps)
 * and gathers the snapshot keys they read.
 */
export class ConditionCompiler {
  readonly #resolve: (operand: Operand) => OperandRef;
  readonly #keys = new Set<string>();
  #counters = 0;

  constructor(resolve: (operand: Operand) => OperandRef) {
    this.#resolve = resolve;
  }

  /** The snapshot keys the compiled conditions read. */
  get keys(): ReadonlySet<string> {
    return this.#keys;
  }

  /** How many counters the compiled conditions keep. */
  get counters(): number {
    return this.#counters;
  }

  compile(condition: Condition): CompiledCondition {
    switch (condition.op) {
      case 'above':
      case 'below':
        return this.#comparison(condition.op, condition.left, condition.right);
      case 'crosses-above':
      case 'crosses-below':
        return this.#crossing(condition.op, condition.left, condition.right);
      case 'for':
        return this.#duration(condition.bars, condition.condition);
      case 'and':
      case 'or':
        return this.#combination(condition.op, condition.conditions);
      case 'not': {
        const inner = this.compile(condition.condition);
        return (inputs, counters) => !inner(inputs, counters);
      }
      case 'regime': {
        const of = condition.of ?? 'market';
        const allowed = new Set(condition.is);
        return (inputs) => {
          const regime = inputs.regimes[of];
          return regime !== null && allowed.has(regime);
        };
      }
      case 'btc-swings': {
        const { is } = condition;
        return (inputs) => inputs.btcSwings === is;
      }
    }
  }

  #operand(operand: Operand): OperandRef {
    const ref = this.#resolve(operand);
    if ('key' in ref) this.#keys.add(ref.key);
    return ref;
  }

  #comparison(op: 'above' | 'below', left: Operand, right: Operand): CompiledCondition {
    const l = this.#operand(left);
    const r = this.#operand(right);
    return (inputs) => compare(op, read(l, inputs.values), read(r, inputs.values));
  }

  #crossing(op: 'crosses-above' | 'crosses-below', left: Operand, right: Operand): CompiledCondition {
    const l = this.#operand(left);
    const r = this.#operand(right);
    const now: 'above' | 'below' = op === 'crosses-above' ? 'above' : 'below';
    return (inputs) => {
      const before = read(l, inputs.previous);
      const beforeOther = read(r, inputs.previous);
      if (before === null || beforeOther === null) return false;
      // Was on the other side, or touching: `!(before > other)` for a cross above.
      return !compare(now, before, beforeOther) && compare(now, read(l, inputs.values), read(r, inputs.values));
    };
  }

  #duration(bars: number, condition: Condition): CompiledCondition {
    const index = this.#counters++;
    const inner = this.compile(condition);
    return (inputs, counters) => {
      const held = inner(inputs, counters);
      const run = held ? Math.min((counters[index] ?? 0) + 1, bars) : 0;
      counters[index] = run;
      return run >= bars;
    };
  }

  #combination(op: 'and' | 'or', conditions: readonly Condition[]): CompiledCondition {
    const parts = conditions.map((c) => this.compile(c));
    return (inputs, counters) => {
      // Every part runs, so the counters below stay right.
      const results = parts.map((part) => part(inputs, counters));
      return op === 'and' ? results.every(Boolean) : results.some(Boolean);
    };
  }
}

/** Bars a condition needs beyond its indicators' warm-up: one for a crossing, N − 1 for "for N bars". */
export function conditionLookback(condition: Condition): number {
  switch (condition.op) {
    case 'above':
    case 'below':
    case 'regime':
    case 'btc-swings':
      return 0;
    case 'crosses-above':
    case 'crosses-below':
      return 1;
    case 'for':
      return condition.bars - 1 + conditionLookback(condition.condition);
    case 'not':
      return conditionLookback(condition.condition);
    case 'and':
    case 'or':
      return Math.max(...condition.conditions.map(conditionLookback));
  }
}
