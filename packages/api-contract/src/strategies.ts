import { z } from 'zod';
import { backtestStrategy } from './backtests.ts';
import { botMode, strategyStage } from './bots.ts';
import { isoDate } from './common.ts';
import { decimalString } from './portfolio.ts';

/**
 * The strategies' versions in the Bot lab (Agents 4-8, ADR 0044): the stage of each, how it did on
 * the operator's side (backtests, paper, live), and what the next stage asks. Only for the
 * platform's own account.
 */

const count = z.number().int().nonnegative();

/** The newest completed backtest on a market: its verification's figures. */
export const strategyBacktestResult = z.object({
  market: z.string(),
  risk: z.enum(['low', 'medium', 'high']),
  sides: z.enum(['long', 'short', 'both']),
  verifyFrom: isoDate,
  periodTo: isoDate,
  ranAt: isoDate,
  totalReturn: z.number(),
  maxDrawdown: z.number(),
  sharpe: z.number().nullable(),
  trades: count,
});
export type StrategyBacktestResult = z.infer<typeof strategyBacktestResult>;

/** All the operator's bots with a version in one mode, the stopped ones included. */
export const strategyRunResult = z.object({
  bots: count,
  /** Those not stopped. */
  active: count,
  /** Days of the longest-running one. */
  days: z.number().nonnegative(),
  trades: count,
  wins: count,
  /** Their budgets together, and what they made or lost on them. */
  budget: decimalString,
  result: decimalString,
});
export type StrategyRunResult = z.infer<typeof strategyRunResult>;

export const strategyResults = z.object({
  backtests: z.array(strategyBacktestResult),
  paper: strategyRunResult,
  live: strategyRunResult,
});
export type StrategyResults = z.infer<typeof strategyResults>;

export const strategyStep = z.object({
  to: strategyStage,
  /** What is still to do before it, in words; empty when the step is open. */
  missing: z.array(z.string()),
  /** What to know before taking it; it does not stop the step. */
  warnings: z.array(z.string()),
});
export type StrategyStep = z.infer<typeof strategyStep>;

export const operatorStrategy = backtestStrategy.extend({
  stage: strategyStage,
  stageSince: isoDate.nullable(),
  /** The modes a new bot of the operator may start in. */
  modes: z.array(botMode),
  /** The definition in the repository is no longer the one tried since paper. */
  changed: z.boolean(),
  results: strategyResults,
  /** When the results were last saved for the catalog. */
  savedAt: isoDate.nullable(),
  /** Null when there is none: published, or retired. */
  next: strategyStep.nullable(),
});
export type OperatorStrategy = z.infer<typeof operatorStrategy>;

export const operatorStrategiesResponse = z.object({ strategies: z.array(operatorStrategy) });
export type OperatorStrategiesResponse = z.infer<typeof operatorStrategiesResponse>;

export const strategyVersionParams = z.object({
  strategy: z.string().regex(/^[a-z][a-z0-9-]{1,47}$/),
  version: z.coerce.number().int().min(1).max(1_000_000),
});

/** The stage the operator wants: the one after the version's own. Publishing asks for the passkey. */
export const advanceStrategyBody = z.object({ to: strategyStage });
export type AdvanceStrategyBody = z.infer<typeof advanceStrategyBody>;
