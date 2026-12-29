import type { Bar } from '../indicators/bar.ts';
import type { PositionSide } from '../strategy/events.ts';
import { roundTripCost } from './config.ts';

/**
 * An idea from its entry to its end. Its plan is written once and followed on closed candles, the same
 * whether a person took it or not. The order of things inside a candle is unknown, so the worst case
 * holds: a stop reached in a candle comes before the target, and a stop moved by it protects from the next.
 */

export interface IdeaPlan {
  readonly coin: string;
  readonly side: PositionSide;
  /** The close of the candle that gave the signal, and when it closed (ms). */
  readonly entry: number;
  readonly at: number;
  readonly stop: number;
  readonly target: number | null;
  /** When it is closed anyway (ms). */
  readonly until: number | null;
  /** The stop follows the best price at this many ranges. */
  readonly trailing: number | null;
}

export interface IdeaProgress {
  /** Followed up to here (ms): the start of the next candle to look at. */
  readonly through: number;
  readonly stop: number;
  readonly best: number;
  /** The range the trailing stop is counted in, of the last candle. */
  readonly atr: number | null;
}

export const IDEA_ENDINGS = ['target', 'stop', 'trailing', 'exit', 'time'] as const;
export type IdeaEnding = (typeof IDEA_ENDINGS)[number];

export interface IdeaResult {
  readonly ending: IdeaEnding;
  /** The end of the candle it closed in (ms). */
  readonly at: number;
  readonly price: number;
  /** What it made after costs, in units of what was risked: 1 is as much as the stop would have lost. */
  readonly result: number;
}

/** A closed candle, with what the idea's own signal says at its close. */
export interface IdeaCandle {
  readonly bar: Bar;
  readonly atr: number | null;
  /** The signal leaves the position at the close. */
  readonly leaves: boolean;
}

export interface FollowedIdea {
  readonly progress: IdeaProgress;
  readonly result: IdeaResult | null;
}

export const startOf = (plan: IdeaPlan, atr: number | null): IdeaProgress => ({
  through: plan.at,
  stop: plan.stop,
  best: plan.entry,
  atr,
});

/** Greater when it is better for the side. */
const signOf = (side: PositionSide): 1 | -1 => (side === 'long' ? 1 : -1);

export function resultOf(plan: IdeaPlan, price: number): number {
  const gained = signOf(plan.side) * (price / plan.entry - 1) - roundTripCost(plan.coin);
  return gained / Math.abs(plan.stop / plan.entry - 1);
}

interface Ending {
  readonly ending: IdeaEnding;
  readonly price: number;
}

/** What closes the idea inside a candle: its stop, at the open when the price jumped past it, or its target. */
function insideOf(plan: IdeaPlan, stop: number, { open, high, low }: Bar): Ending | null {
  const sign = signOf(plan.side);
  const [worst, best] = plan.side === 'long' ? [low, high] : [high, low];
  if (sign * (worst - stop) <= 0) {
    const jumped = sign * (open - stop) < 0;
    return { ending: stop === plan.stop ? 'stop' : 'trailing', price: jumped ? open : stop };
  }
  const { target } = plan;
  return target !== null && sign * (best - target) >= 0 ? { ending: 'target', price: target } : null;
}

/** What closes it at the end of a candle. */
function closingOf(plan: IdeaPlan, candle: IdeaCandle, end: number): Ending | null {
  const price = candle.bar.close;
  if (candle.leaves) return { ending: 'exit', price };
  return plan.until !== null && end >= plan.until ? { ending: 'time', price } : null;
}

/** The stop after a candle: it follows the best price, and only ever in favour. */
function moved(plan: IdeaPlan, progress: IdeaProgress, { bar, atr }: IdeaCandle): Omit<IdeaProgress, 'through'> {
  const sign = signOf(plan.side);
  const reached = plan.side === 'long' ? bar.high : bar.low;
  const best = sign * (reached - progress.best) > 0 ? reached : progress.best;
  const { trailing } = plan;
  if (trailing === null) return { ...progress, best };
  // The distance of the candle before is still the stop's while this one lasts, then its own replaces it.
  const levels = [progress.atr, atr].flatMap((range) => (range === null ? [] : [best - sign * trailing * range]));
  const stop = levels.reduce((tight, level) => (sign * (level - tight) > 0 ? level : tight), progress.stop);
  return { stop, best, atr };
}

/** Follows an idea on the closed candles after `progress.through`, oldest first, each `length` ms long. */
export function followIdea(
  plan: IdeaPlan,
  progress: IdeaProgress,
  candles: readonly IdeaCandle[],
  length: number,
): FollowedIdea {
  let now = progress;
  for (const candle of candles) {
    if (candle.bar.time < now.through) continue;
    const end = candle.bar.time + length;
    const inside = insideOf(plan, now.stop, candle.bar);
    now = { ...moved(plan, now, candle), through: end };
    const ending = inside ?? closingOf(plan, candle, end);
    if (ending !== null) return { progress: now, result: { ...ending, at: end, result: resultOf(plan, ending.price) } };
  }
  return { progress: now, result: null };
}
