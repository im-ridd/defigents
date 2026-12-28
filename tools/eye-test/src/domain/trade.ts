import { BASE, HOUR, type Candle } from './candles.ts';

export type Side = 'long' | 'short';

/** What the person decides. Prices are in the same unit as the candles. */
export interface Plan {
  readonly side: Side;
  /** Null buys or sells at market; a price waits for the market to come to it. */
  readonly limit: number | null;
  readonly stop: number;
  readonly target: number;
}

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

/** 1 for a long, -1 for a short. */
export function sign(side: Side): 1 | -1 {
  return side === 'long' ? 1 : -1;
}

export function planProblem(plan: Plan, price: number): string | null {
  const way = sign(plan.side);
  const entry = plan.limit ?? price;
  if (![entry, plan.stop, plan.target].every((x) => Number.isFinite(x) && x > 0))
    return 'Prices must be positive numbers.';
  if (plan.limit !== null && (plan.limit - price) * way >= 0)
    return 'A limit order must wait on the better side of the price.';
  if ((entry - plan.stop) * way <= 0) return 'The stop must be on the losing side of the entry.';
  if ((plan.target - entry) * way <= 0) return 'The target must be on the winning side of the entry.';
  if (Math.abs(entry - plan.stop) / entry < 0.0005) return 'The stop is too close: at least 0.05% away.';
  return null;
}

interface Fill {
  readonly index: number;
  readonly price: number;
}

function fill(plan: Plan, future: readonly Candle[], horizon: Horizon): Fill | null {
  const first = future[0];
  if (!first) return null;
  if (plan.limit === null) return { index: 0, price: first.o };
  const { limit } = plan;
  const way = sign(plan.side);
  const last = first.t + horizon.fillHours * HOUR;
  const index = future.findIndex((x) => x.t < last && (way > 0 ? x.l < limit * (1 - PAST) : x.h > limit * (1 + PAST)));
  return index < 0 ? null : { index, price: limit };
}

interface Exit {
  readonly time: number;
  readonly price: number;
  readonly reason: ExitReason;
}

/** With stop and target inside the same candle the stop wins; a price that jumps the stop pays the jump. */
function exitIn(candle: Candle, plan: Plan, justFilled: boolean): Exit | null {
  const way = sign(plan.side);
  const time = candle.t + BASE;
  const worst = way > 0 ? candle.l : candle.h;
  const best = way > 0 ? candle.h : candle.l;
  if ((worst - plan.stop) * way <= 0) {
    const jumped = !justFilled && (candle.o - plan.stop) * way < 0;
    return { time, price: jumped ? candle.o : plan.stop, reason: 'stop' };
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
  future: readonly Candle[],
  horizon: Horizon,
  costs: Costs,
): Trade | null {
  const entry = fill(plan, future, horizon);
  const start = entry ? future[entry.index] : undefined;
  if (!entry || !start) return null;
  const end = start.t + horizon.holdHours * HOUR;
  let exit: Exit | null = null;
  let last = start;
  for (let i = entry.index; i < future.length && exit === null; i++) {
    const candle = future[i];
    if (!candle || candle.t >= end) break;
    last = candle;
    exit = exitIn(candle, plan, plan.limit !== null && i === entry.index);
  }
  exit ??= { time: last.t + BASE, price: last.c, reason: 'time' };
  const planned = plan.limit ?? price;
  return {
    entryTime: start.t,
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
