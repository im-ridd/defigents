import { shuffled } from './random.ts';

/** The conditions, written before the first answer (ADR 0061). */
export const RULES = { trades: 80, t: 2, betterThanChance: 0.95, withoutBest: 3, shuffles: 2000 } as const;

export interface Summary {
  readonly count: number;
  readonly won: number;
  readonly mean: number;
  readonly total: number;
  /** How many times larger than its own uncertainty the mean is. Null with fewer than two values. */
  readonly t: number | null;
}

export function summarize(values: readonly number[]): Summary {
  const count = values.length;
  const total = values.reduce((sum, x) => sum + x, 0);
  const mean = count === 0 ? 0 : total / count;
  const spread = Math.sqrt(values.reduce((sum, x) => sum + (x - mean) ** 2, 0) / Math.max(count - 1, 1));
  return {
    count,
    won: values.filter((x) => x > 0).length,
    mean,
    total,
    t: count < 2 || spread === 0 ? null : (mean / spread) * Math.sqrt(count),
  };
}

/**
 * The same plans, given to the questions in a random order: the share of times chance does worse.
 * `table[plan][question]` is the result of a plan on a question, null when it is never filled.
 */
export function shareWorseThan(
  actual: number,
  table: readonly (readonly (number | null)[])[],
  random: () => number,
): number | null {
  const questions = table[0]?.length ?? 0;
  if (table.length === 0 || questions < 2) return null;
  let worse = 0;
  for (let round = 0; round < RULES.shuffles; round++) {
    const order = shuffled(questions, random);
    const results = table.map((row, plan) => row[order[plan] ?? 0] ?? null).filter((x) => x !== null);
    if (results.length === 0 || summarize(results).mean < actual) worse++;
  }
  return worse / RULES.shuffles;
}

export interface Check {
  readonly label: string;
  readonly passed: boolean;
}

export interface Scores {
  readonly net: readonly number[];
  readonly doubleCosts: readonly number[];
  readonly betterThanChance: number | null;
}

export function checks({ net, doubleCosts, betterThanChance }: Scores): Check[] {
  const all = summarize(net);
  const withoutBest = summarize([...net].sort((a, b) => b - a).slice(RULES.withoutBest));
  return [
    { label: `At least ${String(RULES.trades)} trades`, passed: all.count >= RULES.trades },
    {
      label: `Average above zero, and at least ${String(RULES.t)} times its uncertainty`,
      passed: (all.t ?? 0) >= RULES.t,
    },
    { label: 'Still above zero with double costs', passed: summarize(doubleCosts).mean > 0 },
    {
      label: `Better than ${String(RULES.betterThanChance * 100)}% of the same trades at random questions`,
      passed: (betterThanChance ?? 0) >= RULES.betterThanChance,
    },
    { label: `Still above zero without the best ${String(RULES.withoutBest)} trades`, passed: withoutBest.mean > 0 },
  ];
}
