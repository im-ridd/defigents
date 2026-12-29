import { timeframeMs } from '../definition/timeframe.ts';
import { IDEA_RULES, type IdeaSignal } from './config.ts';
import type { IdeaPlan } from './idea.ts';

/**
 * A person's choice on an idea: made while it can still be traded as it was measured, and never changed after.
 * Whoever decides late already sees how it is going, and the record would say nothing.
 */

export const IDEA_CHOICES = ['take', 'pass'] as const;
export type IdeaChoice = (typeof IDEA_CHOICES)[number];

/** Past this share of the distance to the stop, either way, the entry is no longer the one of the plan. */
const MOVED_AWAY = 0.5;

/** The end of the time to decide (ms): one candle of its signal. */
export const decideBy = (signal: IdeaSignal, at: number): number => at + timeframeMs(IDEA_RULES[signal].timeframe);

export const hasMovedAway = ({ entry, stop }: Pick<IdeaPlan, 'entry' | 'stop'>, price: number): boolean =>
  Math.abs(price - entry) > MOVED_AWAY * Math.abs(entry - stop);
