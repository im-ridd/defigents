import { IDEA_SIGNALS, type IdeaSignal } from './config.ts';
import type { IdeaChoice } from './decision.ts';

/**
 * What the ideas made, and whether the person's choice adds anything (Agents 14). The rules were written before the
 * first choice: 100 ideas ended give a hint; 200, with 60 taken and 60 passed, a verdict.
 */

export const IDEA_VERDICT = { hint: 100, ended: 200, each: 60 } as const;
/** A signal that is at a loss after this many ideas is dropped. */
const DROP_AFTER = 100;
/** How many standard errors apart the two groups must be. */
const APART = 2;

export interface EndedIdea {
  readonly signal: IdeaSignal;
  readonly choice: IdeaChoice | null;
  readonly result: number;
}

export interface IdeaGroup {
  readonly count: number;
  readonly won: number;
  /** Null without any. */
  readonly average: number | null;
}

/** `waiting`: too few; `better`: the ideas taken did better than those passed; `no-difference`: they did not. */
export type IdeaVerdict = 'waiting' | 'better' | 'no-difference';

export interface IdeaRecord {
  readonly all: IdeaGroup;
  readonly taken: IdeaGroup;
  readonly passed: IdeaGroup;
  /** Nobody answered in time. */
  readonly unanswered: IdeaGroup;
  readonly verdict: IdeaVerdict;
  readonly signals: readonly (IdeaGroup & { readonly signal: IdeaSignal; readonly toDrop: boolean })[];
}

const meanOf = (values: readonly number[]): number => values.reduce((sum, v) => sum + v, 0) / values.length;

function groupOf(ideas: readonly EndedIdea[]): IdeaGroup {
  const results = ideas.map((i) => i.result);
  return {
    count: results.length,
    won: results.filter((r) => r > 0).length,
    average: results.length === 0 ? null : meanOf(results),
  };
}

/** The squared standard error of the mean. */
function errorOf(values: readonly number[]): number {
  const mean = meanOf(values);
  return values.reduce((sum, v) => sum + (v - mean) ** 2, 0) / (values.length - 1) / values.length;
}

function verdictOf(ended: number, taken: readonly number[], passed: readonly number[]): IdeaVerdict {
  const { each } = IDEA_VERDICT;
  if (ended < IDEA_VERDICT.ended || taken.length < each || passed.length < each) return 'waiting';
  const apart = (meanOf(taken) - meanOf(passed)) / Math.sqrt(errorOf(taken) + errorOf(passed));
  return apart >= APART ? 'better' : 'no-difference';
}

export function ideaRecord(ended: readonly EndedIdea[]): IdeaRecord {
  const chosen = (choice: IdeaChoice | null): EndedIdea[] => ended.filter((i) => i.choice === choice);
  const [taken, passed] = [chosen('take'), chosen('pass')];
  const results = (ideas: readonly EndedIdea[]): number[] => ideas.map((i) => i.result);
  return {
    all: groupOf(ended),
    taken: groupOf(taken),
    passed: groupOf(passed),
    unanswered: groupOf(chosen(null)),
    verdict: verdictOf(ended.length, results(taken), results(passed)),
    signals: IDEA_SIGNALS.map((signal) => {
      const group = groupOf(ended.filter((i) => i.signal === signal));
      return { signal, ...group, toDrop: group.count >= DROP_AFTER && (group.average ?? 0) <= 0 };
    }),
  };
}
