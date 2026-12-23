import { z } from 'zod';
import { backtestStrategy } from './backtests.ts';
import { botMode, botStrategy, strategyStage } from './bots.ts';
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
  /** Null without trades, or when it was saved before 4-9. */
  winRate: z.number().nullable().default(null),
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

/**
 * A curve of the catalog: the return since the start at the end of each day (0.12 = +12%), the first
 * point the day before. Never amounts: the paper and live ones come from the operator's own bots.
 */
export const returnCurve = z.array(z.object({ day: z.iso.date(), value: z.number() }));
export type ReturnCurve = z.infer<typeof returnCurve>;

/** The results as `strategy_versions` keeps them (Agents 4-9); those saved before have no curves. */
export const savedStrategyResults = z.object({
  backtests: z.array(strategyBacktestResult.extend({ curve: returnCurve.default([]) })),
  paper: strategyRunResult.extend({ curve: returnCurve.default([]) }),
  live: strategyRunResult.extend({ curve: returnCurve.default([]) }),
});
export type SavedStrategyResults = z.infer<typeof savedStrategyResults>;

/** How the operator's bots did in one mode, as everyone may see it: shares, days and counts only. */
export const catalogRun = z.object({
  days: count,
  trades: count,
  wins: count,
  totalReturn: z.number(),
  curve: returnCurve,
});
export type CatalogRun = z.infer<typeof catalogRun>;

export const catalogBacktest = strategyBacktestResult.omit({ ranAt: true }).extend({ curve: returnCurve });
export type CatalogBacktest = z.infer<typeof catalogBacktest>;

/** A strategy of the users' catalog (Agents 4-9), with the results last saved by the operator. */
export const catalogStrategy = botStrategy.extend({
  publishedAt: isoDate.nullable(),
  results: z
    .object({
      savedAt: isoDate,
      backtests: z.array(catalogBacktest),
      /** Null when no bot of the operator ran in that mode. */
      paper: catalogRun.nullable(),
      live: catalogRun.nullable(),
    })
    .nullable(),
});
export type CatalogStrategy = z.infer<typeof catalogStrategy>;

/** The strategies the workspace may start: the published ones, and for the platform's own those on trial. */
export const strategyCatalogResponse = z.object({ strategies: z.array(catalogStrategy) });
export type StrategyCatalogResponse = z.infer<typeof strategyCatalogResponse>;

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
