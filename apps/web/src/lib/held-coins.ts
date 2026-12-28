import type { HeldCoinsSummary } from '@defigents/api-contract';
import { formatAmount } from './format.ts';
import { percentOf } from './pnl.ts';
import { percent } from './ratios.ts';
import { count, DAY, moneyResult, READY, roughTime, type Goal, type Trial } from './trials.ts';

/** The simulated trials of the Lab that hold many coins (ADR 0048, 0059): what they tell alike. */

const WEEK = 7 * DAY;

/** What 1,000 USD of orders cost in the simulations, fees and prices of the order books together. */
export const SIMULATED_COST = 0.85;

export type Held = HeldCoinsSummary & { readonly nextReviewAt: string | null };

/** How long one runs, and what it is given up for: results its simulation almost never had. */
export interface HeldJudge {
  readonly weeks: number;
  /** In percent of the capital, at the end of the weeks. */
  readonly leastResult: number;
  /** From the highest, at any time. */
  readonly worstFall: number;
}

/** What tells one kind from another. */
export interface HeldKind<T extends Held> extends Pick<Trial, 'group' | 'name' | 'guide' | 'question' | 'decision'> {
  readonly href: (id: string) => string;
  readonly judge: HeldJudge;
  /** How often it decides: "daily candles". */
  readonly pace: string;
  /** How it goes, in a sentence or two. */
  readonly soFar: (held: T, weeks: number) => string;
  /** When the first positions can open, for one that has none yet. */
  readonly first: (reviewAt: string) => string;
  /** What it does at its next review; null when it is not worth telling. */
  readonly next: (held: T) => string | null;
  /** Why it is given up at the end of its weeks, besides what it lost; null when nothing else rules it out. */
  readonly ruledOut?: (held: T) => string | null;
}

export const heldCosts = ({ fees, crossing }: Pick<Held, 'fees' | 'crossing'>): number =>
  Number(fees) + Number(crossing);

/** What 1,000 USD of its orders cost; null before the first one. */
export function costPerThousand(held: Pick<Held, 'fees' | 'crossing' | 'traded'>): number | null {
  const traded = Number(held.traded);
  return traded === 0 ? null : (heldCosts(held) / traded) * 1000;
}

/** In percent of the capital. */
export const heldResult = ({ result, capital }: Held): number => percentOf(Number(result), Number(capital)) ?? 0;

/** Whole weeks since it could first open something. */
function weeksOf({ tradingSince, steppedAt }: Held): number {
  if (tradingSince === null || steppedAt === null) return 0;
  return Math.max(0, Math.floor((Date.parse(steppedAt) - Date.parse(tradingSince)) / WEEK));
}

const fellTooMuch = ({ deepest }: Held, { worstFall }: HeldJudge): boolean => deepest > worstFall;

/** Why it is given up at the end of its weeks; null when nothing rules it out. */
function ruledOut<T extends Held>(held: T, kind: HeldKind<T>): string | null {
  const { leastResult } = kind.judge;
  if (heldResult(held) < leastResult) return `It lost more than ${String(-leastResult)}%.`;
  return kind.ruledOut?.(held) ?? null;
}

function verdictOf<T extends Held>(held: T, kind: HeldKind<T>, weeks: number): Trial['verdict'] {
  if (held.status === 'stopped') return { label: 'Stopped', tone: 'neutral' };
  if (held.status === 'stopping') return { label: 'Stopping', tone: 'warn' };
  if (held.tradingSince === null) return { label: 'Waiting', tone: 'warn' };
  if (fellTooMuch(held, kind.judge)) return { label: 'Fell too much', tone: 'bad' };
  if (weeks < kind.judge.weeks) return { label: 'Too early', tone: 'neutral' };
  return ruledOut(held, kind) === null ? { label: 'Not ruled out', tone: 'good' } : { label: 'Ruled out', tone: 'bad' };
}

function missingOf<T extends Held>(held: T, kind: HeldKind<T>, { done, of }: Goal): string {
  const { status, deepest, tradingSince, nextReviewAt } = held;
  if (status !== 'running') return 'Nothing: it was stopped.';
  if (fellTooMuch(held, kind.judge)) {
    const limit = percent(kind.judge.worstFall);
    return `Nothing: it fell ${percent(deepest)} from its highest, and ${limit} was the limit.`;
  }
  if (done >= of) return `Nothing: there is enough to decide. ${ruledOut(held, kind) ?? ''}`.trim();
  const wait = `${count(of - done, 'more week')}, ${roughTime((of - done) * 7)}.`;
  return tradingSince === null && nextReviewAt !== null ? `${wait} ${kind.first(nextReviewAt)}` : wait;
}

/** Days until its weeks are over, or null when there is nothing to wait for. */
function daysLeft({ status, tradingSince, nextReviewAt }: Held, { weeks }: HeldJudge, now: number): number | null {
  const from = tradingSince ?? nextReviewAt;
  return status !== 'running' || from === null ? null : (Date.parse(from) - now) / DAY + weeks * 7;
}

function nextOf<T extends Held>(held: T, kind: HeldKind<T>): Trial['next'] {
  if (held.status !== 'running' || held.nextReviewAt === null) return null;
  const what = kind.next(held);
  return what === null ? null : { at: Date.parse(held.nextReviewAt), what };
}

/** One of them, told like every other trial of the Lab. */
export function heldTrialOf<T extends Held>(held: T, kind: HeldKind<T>, now: number): Trial {
  const { judge, group, name, guide, question, decision } = kind;
  const weeks = weeksOf(held);
  const goal: Goal = { label: 'weeks', done: Math.min(weeks, judge.weeks), of: judge.weeks };
  const running = held.status === 'running';
  const ready = running && (weeks >= judge.weeks || fellTooMuch(held, judge));
  const wait = daysLeft(held, judge, now);
  return {
    key: held.id,
    href: kind.href(held.id),
    group,
    name,
    guide,
    setup: `Paper · ${formatAmount(held.capital)} USDC on Hyperliquid · ${kind.pace}`,
    verdict: verdictOf(held, kind, weeks),
    realFunds: false,
    result: held.tradingSince === null ? null : moneyResult(Number(held.result), Number(held.capital)),
    goals: running ? [goal] : [],
    needsYou: ready ? READY : null,
    answerAt: ready || wait === null ? null : now + wait * DAY,
    next: nextOf(held, kind),
    question,
    soFar: kind.soFar(held, weeks),
    missing: missingOf(held, kind, goal),
    decision,
    finished: held.status === 'stopped',
  };
}
