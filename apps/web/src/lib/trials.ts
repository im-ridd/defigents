import type { EventLook } from './bots.ts';
import { formatDay, formatPrice, signedUsd } from './format.ts';
import { percentFormat, percentOf, signedPercent } from './pnl.ts';

/**
 * The trials of the Lab, all told in the same way: what each one does, how it goes, what is missing and
 * when it can be decided. Every figure is for display: nothing here moves a stage.
 */

export const DAY = 86_400_000;
export const DAYS_A_MONTH = 30.44;

/** What a trial is for: the sections of the Lab. */
export type TrialGroup = 'trading' | 'funding' | 'points' | 'swaps';

/** One of the things that are missing to decide. */
export interface Goal {
  readonly label: string;
  readonly done: number;
  readonly of: number;
}

/** What a trial does, for whoever does not remember it. */
export interface TrialGuide {
  /** In a sentence or two, for the list. */
  readonly what: string;
  readonly how: string;
  /** The same with made-up numbers; null when nobody wrote one. */
  readonly example: string | null;
}

export interface TrialResult {
  /** Its sign gives the colour. */
  readonly value: number;
  readonly text: string;
  /** What it is measured on: "+0.32% of $1,000", "a year". */
  readonly note: string;
}

export interface Trial {
  readonly key: string;
  readonly href: string;
  readonly group: TrialGroup;
  readonly name: string;
  readonly guide: TrialGuide;
  /** Where it runs: "Paper · BTC". */
  readonly setup: string;
  readonly realFunds: boolean;
  readonly verdict: Pick<EventLook, 'label' | 'tone'>;
  /** Null before there is one. */
  readonly result: TrialResult | null;
  /** Empty when nothing runs. */
  readonly goals: readonly Goal[];
  /** What the operator has to do now, in a few words; null when there is nothing. */
  readonly needsYou: string | null;
  /** When there should be enough to decide, in milliseconds; null when it cannot be told. */
  readonly answerAt: number | null;
  /** The next thing it does by itself: "opens its first positions". */
  readonly next: { readonly at: number; readonly what: string } | null;
  readonly question: string;
  readonly soFar: string;
  readonly missing: string;
  readonly decision: string;
  /** It is over: listed apart. */
  readonly finished: boolean;
}

export const READY = 'Ready to decide';

export const count = (value: number, word: string): string => `${String(value)} ${word}${value === 1 ? '' : 's'}`;

export const whole = (value: number): string => percentFormat(0).format(value);

const goalText = ({ label, done, of }: Goal): string => `${whole(done)} of ${whole(of)} ${label}`;

/** "3 of 30 days · 0 of 10 trades". */
export const progressText = (goals: readonly Goal[]): string => goals.map(goalText).join(' · ');

/** How far the goal that is furthest behind is, from 0 to 1. */
export const progressShare = (goals: readonly Goal[]): number => Math.min(1, ...goals.map(({ done, of }) => done / of));

export const reached = (goals: readonly Goal[]): boolean => goals.every(({ done, of }) => done >= of);

/** "about 3 weeks", "about 7 months". */
export function roughTime(days: number): string {
  if (days < 14) return `about ${count(Math.max(1, Math.round(days)), 'day')}`;
  if (days < 60) return `about ${count(Math.round(days / 7), 'week')}`;
  return `about ${count(Math.round(days / DAYS_A_MONTH), 'month')}`;
}

/** What was made in dollars, next to its share of the money it uses. */
export const moneyResult = (value: number, capital: number): TrialResult => ({
  value,
  text: signedUsd(value),
  note: `${signedPercent(percentOf(value, capital)) || '0%'} of ${formatPrice(String(capital))}`,
});

/** The list of the trials: a tab of Agents, for the operator only. */
export const LAB_HREF = '/agents?tab=lab';

/** What a trial waits for, in a few words: the operator, a day, or its goals. */
export function statusText({ needsYou, answerAt, goals }: Trial): string | null {
  if (needsYou !== null) return needsYou;
  if (goals.length === 0) return null;
  if (answerAt === null) return `${progressText(goals)} to decide`;
  return `Answer around ${formatDay(new Date(answerAt).toISOString())}`;
}

const byAnswer = (a: Trial, b: Trial): number => {
  if (a.answerAt === b.answerAt) return 0;
  return (a.answerAt ?? Infinity) - (b.answerAt ?? Infinity);
};

/** The trials of a section that are not over: first the ones that need the operator, then by the day of their answer. */
export const trialsOf = (trials: readonly Trial[], group: TrialGroup): Trial[] =>
  trials
    .filter((t) => t.group === group && !t.finished)
    .toSorted((a, b) => Number(b.needsYou !== null) - Number(a.needsYou !== null) || byAnswer(a, b));

export interface LabSummary {
  readonly running: number;
  readonly realFunds: number;
  readonly needsYou: readonly Trial[];
  /** The first thing one of them does by itself. */
  readonly next: { readonly at: number; readonly text: string } | null;
  /** The first one that should have an answer. */
  readonly answer: { readonly at: number; readonly name: string } | null;
}

const soonest = <T extends { readonly at: number }>(dates: readonly T[]): T | null =>
  dates.toSorted((a, b) => a.at - b.at)[0] ?? null;

/** What to know of all the trials at a glance. */
export function labSummary(trials: readonly Trial[], now: number = Date.now()): LabSummary {
  const active = trials.filter((t) => !t.finished);
  const running = active.filter((t) => t.goals.length > 0);
  return {
    running: running.length,
    realFunds: running.filter((t) => t.realFunds).length,
    needsYou: active.filter((t) => t.needsYou !== null),
    next: soonest(
      active.flatMap(({ name, next }) =>
        next === null || next.at <= now ? [] : [{ at: next.at, text: `${name} ${next.what}` }],
      ),
    ),
    answer: soonest(running.flatMap(({ name, answerAt }) => (answerAt === null ? [] : [{ at: answerAt, name }]))),
  };
}
