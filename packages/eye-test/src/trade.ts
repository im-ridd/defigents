import type { Bar } from '@defigents/strategies';
import { BASE, HOUR } from './bars.ts';
import { sign, type Plan } from './plan.ts';

/** Fractions of the price paid on each side. */
export interface Costs {
  readonly market: number;
  readonly limit: number;
}

export interface Horizon {
  /** How long a limit order waits before it is dropped. */
  readonly fillHours: number;
  /** How long a position stays open at most. */
  readonly holdHours: number;
}

export type ExitReason = 'stop' | 'target' | 'time';

export interface Trade {
  readonly entryTime: number;
  readonly exitTime: number;
  readonly entry: number;
  readonly exit: number;
  readonly reason: ExitReason;
  /** Everything below is a fraction of the entry price. */
  readonly gross: number;
  readonly cost: number;
  readonly risk: number;
}

/** A limit order counts as done only when the price goes past it by this much: touching it is not enough. */
const PAST = 0.0002;

interface Fill {
  readonly index: number;
  readonly price: number;
}

function fill(plan: Plan, future: readonly Bar[], horizon: Horizon): Fill | null {
  const first = future[0];
  if (!first) return null;
  if (plan.limit === null) return { index: 0, price: first.open };
  const { limit } = plan;
  const way = sign(plan.side);
  const last = first.time + horizon.fillHours * HOUR;
  const index = future.findIndex(
    (x) => x.time < last && (way > 0 ? x.low < limit * (1 - PAST) : x.high > limit * (1 + PAST)),
  );
  return index < 0 ? null : { index, price: limit };
}

interface Exit {
  readonly time: number;
  readonly price: number;
  readonly reason: ExitReason;
}

/** With stop and target inside the same candle the stop wins; a price that jumps the stop pays the jump. */
function exitIn(bar: Bar, plan: Plan, justFilled: boolean): Exit | null {
  const way = sign(plan.side);
  const time = bar.time + BASE;
  const worst = way > 0 ? bar.low : bar.high;
  const best = way > 0 ? bar.high : bar.low;
  if ((worst - plan.stop) * way <= 0) {
    const jumped = !justFilled && (bar.open - plan.stop) * way < 0;
    return { time, price: jumped ? bar.open : plan.stop, reason: 'stop' };
  }
  // Inside the candle that filled a limit order nobody knows if the target came before or after.
  if (!justFilled && (best - plan.target * (1 + way * PAST)) * way >= 0)
    return { time, price: plan.target, reason: 'target' };
  return null;
}

/** Follows a plan on the candles after the decision. Null when a limit order is never reached or no candle follows. */
export function follow(
  plan: Plan,
  price: number,
  future: readonly Bar[],
  horizon: Horizon,
  costs: Costs,
): Trade | null {
  const entry = fill(plan, future, horizon);
  const start = entry ? future[entry.index] : undefined;
  if (!entry || !start) return null;
  const end = start.time + horizon.holdHours * HOUR;
  let exit: Exit | null = null;
  let last = start;
  for (let i = entry.index; i < future.length && exit === null; i++) {
    const bar = future[i];
    if (!bar || bar.time >= end) break;
    last = bar;
    exit = exitIn(bar, plan, plan.limit !== null && i === entry.index);
  }
  exit ??= { time: last.time + BASE, price: last.close, reason: 'time' };
  const planned = plan.limit ?? price;
  return {
    entryTime: start.time,
    exitTime: exit.time,
    entry: entry.price,
    exit: exit.price,
    reason: exit.reason,
    gross: sign(plan.side) * (exit.price / entry.price - 1),
    cost: (plan.limit === null ? costs.market : costs.limit) + (exit.reason === 'target' ? costs.limit : costs.market),
    risk: Math.abs(planned - plan.stop) / planned,
  };
}

/** The result in multiples of what was at risk: 1 is a win as large as the planned loss. */
export function resultInRisks(trade: Trade, costTimes = 1): number {
  return (trade.gross - costTimes * trade.cost) / trade.risk;
}
