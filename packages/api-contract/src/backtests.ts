import { z } from 'zod';
import { isoDate, uuid } from './common.ts';
import { decimalString } from './portfolio.ts';

/**
 * Backtests on the operator page (Agents 4-5, ADR 0044): the strategies of the catalog, the runs
 * with their figures, and one run's whole report. Ratios are plain numbers (0.12 = +12%), amounts
 * exact decimals in USDC, the times inside a report milliseconds since the epoch.
 */

const count = z.number().int().nonnegative();
const ms = z.number().int();

export const marketPhase = z.enum(['bull', 'range', 'bear', 'unknown']);
export type MarketPhase = z.infer<typeof marketPhase>;

const riskLevel = z.enum(['low', 'medium', 'high']);
const sideChoice = z.enum(['long', 'short', 'both']);

const curveStats = {
  netProfit: decimalString,
  totalReturn: z.number(),
  maxDrawdown: z.number(),
  sharpe: z.number().nullable(),
  sortino: z.number().nullable(),
  exposure: z.number(),
  bars: count,
  days: count,
};

const tradeStats = {
  trades: count,
  winRate: z.number().nullable(),
  profitFactor: z.number().nullable(),
  fees: decimalString,
  funding: decimalString,
};

export const backtestMetrics = z.object({
  startEquity: decimalString,
  endEquity: decimalString,
  ...curveStats,
  ...tradeStats,
});
export type BacktestMetrics = z.infer<typeof backtestMetrics>;

export const backtestPhaseMetrics = z.object({ phase: marketPhase, ...curveStats, ...tradeStats });
export type BacktestPhaseMetrics = z.infer<typeof backtestPhaseMetrics>;

export const backtestTrade = z.object({
  side: z.enum(['long', 'short']),
  openedAt: ms,
  closedAt: ms,
  size: decimalString,
  entryPrice: decimalString,
  exitPrice: decimalString,
  gross: decimalString,
  fees: decimalString,
  funding: decimalString,
  net: decimalString,
  reason: z.enum(['stop', 'take-profit', 'trailing', 'breakeven', 'time', 'exit', 'reverse', 'liquidation', 'end']),
  phase: marketPhase,
});
export type BacktestTrade = z.infer<typeof backtestTrade>;

export const backtestSegment = z.object({
  from: ms,
  to: ms,
  metrics: backtestMetrics,
  phases: z.array(backtestPhaseMetrics),
  /** The equity at the close of each day, after the start. */
  curve: z.array(z.object({ time: ms, equity: decimalString })),
  trades: z.array(backtestTrade),
  data: z.object({
    bars: count,
    sources: z.object({ hyperliquid: count, binance: count }),
    gaps: count,
    warmupShort: z.boolean(),
    fundingHours: count,
    fundingMissing: count,
    unfilled: count,
    /** Entry signals held back, by reason. */
    blocked: z.record(z.string(), count),
  }),
});
export type BacktestSegment = z.infer<typeof backtestSegment>;

const botParams = z.object({ market: z.string(), budget: decimalString, risk: riskLevel, sides: sideChoice });

export const backtestReport = z.object({
  strategy: z.object({ id: z.string(), version: z.number().int(), name: z.string(), timeframe: z.string() }),
  market: z.string(),
  params: botParams,
  costs: z.object({
    takerFee: decimalString,
    makerFee: decimalString,
    spreadBps: z.number(),
    impact: z.number(),
    stopBps: z.number(),
  }),
  calibration: backtestSegment,
  verification: backtestSegment,
});
export type BacktestReport = z.infer<typeof backtestReport>;

/** A strategy of the catalog, with what a backtest of it may choose. */
export const backtestStrategy = z.object({
  id: z.string(),
  version: z.number().int(),
  name: z.string(),
  summary: z.string(),
  timeframe: z.string(),
  markets: z.array(z.string()),
  budget: z.object({ min: decimalString, max: decimalString }),
  risk: riskLevel,
  sides: z.array(sideChoice),
  defaultSides: sideChoice,
  /** Its results do not justify real money yet: it runs only in paper. */
  paperOnly: z.boolean(),
});
export type BacktestStrategy = z.infer<typeof backtestStrategy>;

export const backtestRunStatus = z.enum(['running', 'done', 'failed']);
export type BacktestRunStatus = z.infer<typeof backtestRunStatus>;

export const backtestRunSummary = z.object({
  id: uuid,
  strategy: z.string(),
  version: z.number().int(),
  /** The venue's name of the market (`BTC`). */
  market: z.string(),
  timeframe: z.string(),
  params: botParams,
  periodFrom: isoDate,
  verifyFrom: isoDate,
  periodTo: isoDate,
  status: backtestRunStatus,
  origin: z.enum(['operator', 'cli']),
  error: z.string().nullable(),
  createdAt: isoDate,
  finishedAt: isoDate.nullable(),
  calibration: backtestMetrics.nullable(),
  verification: backtestMetrics.nullable(),
});
export type BacktestRunSummary = z.infer<typeof backtestRunSummary>;

export const operatorBacktestsResponse = z.object({
  /** False where the API has no queue to the worker (development without Valkey). */
  available: z.boolean(),
  strategies: z.array(backtestStrategy),
  /** The newest runs first. */
  runs: z.array(backtestRunSummary),
});
export type OperatorBacktestsResponse = z.infer<typeof operatorBacktestsResponse>;

export const backtestRunResponse = backtestRunSummary.extend({ report: backtestReport.nullable() });
export type BacktestRunResponse = z.infer<typeof backtestRunResponse>;

export const backtestRunParams = z.object({ id: uuid });

/** Days (UTC) of the period; the verification starts at `verifyFrom`, or at the last 30% of it. */
export const backtestLaunchBody = z.object({
  strategy: z.string().regex(/^[a-z][a-z0-9-]{1,47}$/),
  version: z.number().int().min(1).optional(),
  market: z.string().regex(/^[A-Za-z0-9:]{1,32}$/),
  budget: decimalString,
  risk: riskLevel.optional(),
  sides: sideChoice.optional(),
  from: z.iso.date(),
  to: z.iso.date(),
  verifyFrom: z.iso.date().optional(),
});
export type BacktestLaunchBody = z.infer<typeof backtestLaunchBody>;

export const backtestLaunchResponse = z.object({ runId: uuid });
export type BacktestLaunchResponse = z.infer<typeof backtestLaunchResponse>;
