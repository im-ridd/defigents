import type { Condition, Operand } from '../conditions/condition.ts';
import { timeframeMs } from '../definition/timeframe.ts';
import { barKey, resolvedKey, type CompiledStrategy } from './compile.ts';
import { advance } from './series.ts';
import type { StrategyState } from './step.ts';

/**
 * What a strategy waits for, in prices: where the close of the candle now forming would open or close
 * a position. Read from its definition and its memory, for the user to see on the chart; the bot
 * itself always decides with its step, at the close.
 */

export interface PlannedEntry {
  /** The close must pass this price; null when the entry depends on no single price (averages crossing). */
  readonly price: number | null;
  /** Whether its other conditions (the trend filter) hold now; null when that cannot be told here. */
  readonly clear: boolean | null;
}

export interface StrategyPlan {
  readonly long: PlannedEntry | null;
  readonly short: PlannedEntry | null;
  /** The close past which an open position of each side closes, or null when no single price does. */
  readonly exitLong: number | null;
  readonly exitShort: number | null;
}

type Values = Readonly<Record<string, number | null>>;
type Comparison = Extract<Condition, { left: Operand }>;

function valueOf(compiled: CompiledStrategy, operand: Operand, values: Values): number | null {
  if ('value' in operand) return operand.value;
  if ('indicator' in operand) return values[resolvedKey(compiled, operand.indicator, operand.output)] ?? null;
  return values[barKey(operand.series ?? 'main', operand.bar)] ?? null;
}

const isComparison = (condition: Condition): condition is Comparison => 'left' in condition;

/** The close of the strategy's own candles against something else: the price that triggers it. */
function isPriceTrigger(condition: Condition): condition is Comparison {
  if (!isComparison(condition) || !('bar' in condition.left)) return false;
  return condition.left.bar === 'close' && (condition.left.series ?? 'main') === 'main';
}

function holds(compiled: CompiledStrategy, condition: Condition, values: Values): boolean | null {
  if (condition.op !== 'above' && condition.op !== 'below') return null;
  const left = valueOf(compiled, condition.left, values);
  const right = valueOf(compiled, condition.right, values);
  if (left === null || right === null) return null;
  return condition.op === 'above' ? left > right : left < right;
}

/** One that fails is enough to say no; one unknown leaves the rest unknown. */
function allHold(states: readonly (boolean | null)[]): boolean | null {
  if (states.includes(false)) return false;
  return states.includes(null) ? null : true;
}

const parts = (condition: Condition): readonly Condition[] =>
  condition.op === 'and' ? condition.conditions : [condition];

function triggerPrice(compiled: CompiledStrategy, condition: Condition | undefined, values: Values): number | null {
  if (condition === undefined) return null;
  const triggers = parts(condition).filter(isPriceTrigger);
  const [trigger] = triggers;
  return trigger === undefined || triggers.length > 1 ? null : valueOf(compiled, trigger.right, values);
}

function plannedEntry(
  compiled: CompiledStrategy,
  condition: Condition | undefined,
  values: Values,
): PlannedEntry | null {
  if (condition === undefined) return null;
  // A crossing is what the entry waits for, not a condition that already holds or not.
  const gates = parts(condition).filter((c) => !isPriceTrigger(c) && !c.op.startsWith('crosses'));
  const states = gates.map((gate) => holds(compiled, gate, values));
  return { price: triggerPrice(compiled, condition, values), clear: allHold(states) };
}

/** The plan at `price`, or null while the strategy warms up. */
export function strategyPlan(compiled: CompiledStrategy, state: StrategyState, price: number): StrategyPlan | null {
  if (state.lastBar === null) return null;
  const { definition } = compiled;
  const time = state.lastBar + timeframeMs(definition.timeframe);
  const forming = { time, open: price, high: price, low: price, close: price, volume: 0 };
  const { values } = advance(compiled, state.series, forming);
  if (compiled.keys.some((key) => (values[key] ?? null) === null)) return null;
  const { entry, exit } = definition;
  return {
    long: plannedEntry(compiled, entry.long, values),
    short: plannedEntry(compiled, entry.short, values),
    exitLong: triggerPrice(compiled, exit.long, values),
    exitShort: triggerPrice(compiled, exit.short, values),
  };
}
