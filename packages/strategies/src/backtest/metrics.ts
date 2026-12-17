import {
  addDecimals,
  compareDecimals,
  decimal,
  subtractDecimals,
  sumDecimals,
  type DecimalString,
} from '@defigents/core';
import { PHASES, type Phase } from './history.ts';
import type { BacktestTrade, BarRecord, SimulationResult } from './simulator.ts';

/**
 * The figures of a backtest (ADR 0044): amounts as exact decimals, ratios as plain numbers (they
 * are statistics, not money). Returns are fractions (0.12 = +12%). Sharpe and Sortino come from the
 * daily returns, annualised over 365 days (crypto trades every day), with no risk-free rate.
 */

const DAY = 86_400_000;
const YEAR_DAYS = 365;
const RATIO_DIGITS = 6;

export interface TradeStats {
  readonly trades: number;
  /** Share of trades with a positive net result; null with no trade. */
  readonly winRate: number | null;
  /** Gains over losses (after costs); null with no losing trade. */
  readonly profitFactor: number | null;
  readonly fees: DecimalString;
  readonly funding: DecimalString;
}

export interface CurveStats {
  readonly netProfit: DecimalString;
  readonly totalReturn: number;
  /** The deepest fall from a high of the equity, as a fraction (0.2 = 20% below the high). */
  readonly maxDrawdown: number;
  readonly sharpe: number | null;
  readonly sortino: number | null;
  /** Share of the candles with a position. */
  readonly exposure: number;
  readonly bars: number;
  readonly days: number;
}

export interface Metrics extends CurveStats, TradeStats {
  readonly startEquity: DecimalString;
  readonly endEquity: DecimalString;
}

export interface PhaseMetrics extends CurveStats, TradeStats {
  readonly phase: Phase;
}

/** The equity at the end of each day, for the chart (and the start). */
export interface CurvePoint {
  readonly time: number;
  readonly equity: DecimalString;
}

const ZERO = decimal('0');

function round(value: number): number {
  const factor = 10 ** RATIO_DIGITS;
  return Math.round(value * factor) / factor;
}

interface Step {
  readonly bar: BarRecord;
  /** Return of the candle, and its change in money. */
  readonly ret: number;
  readonly change: DecimalString;
}

function stepsOf(result: SimulationResult): Step[] {
  let previous = result.startEquity;
  return result.bars.map((bar) => {
    const before = Number(previous);
    const ret = before > 0 ? Number(bar.equity) / before - 1 : 0;
    const change = subtractDecimals(bar.equity, previous);
    previous = bar.equity;
    return { bar, ret, change };
  });
}

function compounded(returns: readonly number[]): number {
  return returns.reduce((value, r) => value * (1 + r), 1) - 1;
}

function maxDrawdown(returns: readonly number[]): number {
  let value = 1;
  let peak = 1;
  let deepest = 0;
  for (const r of returns) {
    value *= 1 + r;
    peak = Math.max(peak, value);
    deepest = Math.max(deepest, peak > 0 ? 1 - value / peak : 0);
  }
  return deepest;
}

/** Returns of each day (UTC) the steps cover, from the candles' own returns. */
function dailyReturns(steps: readonly Step[]): number[] {
  const days = new Map<number, number>();
  for (const { bar, ret } of steps) {
    const day = Math.floor(bar.start / DAY);
    days.set(day, (days.get(day) ?? 1) * (1 + ret));
  }
  return [...days.values()].map((growth) => growth - 1);
}

function mean(values: readonly number[]): number {
  return values.reduce((sum, v) => sum + v, 0) / values.length;
}

export function sharpeRatio(daily: readonly number[]): number | null {
  if (daily.length < 2) return null;
  const average = mean(daily);
  const variance = daily.reduce((sum, r) => sum + (r - average) ** 2, 0) / (daily.length - 1);
  if (variance <= 0) return null;
  return (average / Math.sqrt(variance)) * Math.sqrt(YEAR_DAYS);
}

export function sortinoRatio(daily: readonly number[]): number | null {
  if (daily.length < 2) return null;
  const downside = Math.sqrt(daily.reduce((sum, r) => sum + Math.min(r, 0) ** 2, 0) / daily.length);
  if (downside <= 0) return null;
  return (mean(daily) / downside) * Math.sqrt(YEAR_DAYS);
}

const nullableRound = (value: number | null): number | null => (value === null ? null : round(value));

function curveStats(steps: readonly Step[]): CurveStats {
  const returns = steps.map((s) => s.ret);
  const daily = dailyReturns(steps);
  const held = steps.filter((s) => s.bar.held).length;
  return {
    netProfit: sumDecimals(steps.map((s) => s.change)),
    totalReturn: round(compounded(returns)),
    maxDrawdown: round(maxDrawdown(returns)),
    sharpe: nullableRound(sharpeRatio(daily)),
    sortino: nullableRound(sortinoRatio(daily)),
    exposure: steps.length === 0 ? 0 : round(held / steps.length),
    bars: steps.length,
    days: daily.length,
  };
}

export function tradeStats(trades: readonly BacktestTrade[]): TradeStats {
  let gains = ZERO;
  let losses = ZERO;
  let wins = 0;
  for (const trade of trades) {
    const sign = compareDecimals(trade.net, ZERO);
    if (sign > 0) {
      wins += 1;
      gains = addDecimals(gains, trade.net);
    } else if (sign < 0) {
      losses = subtractDecimals(losses, trade.net);
    }
  }
  return {
    trades: trades.length,
    winRate: trades.length === 0 ? null : round(wins / trades.length),
    profitFactor: compareDecimals(losses, ZERO) === 0 ? null : round(Number(gains) / Number(losses)),
    fees: sumDecimals(trades.map((t) => t.fees)),
    funding: sumDecimals(trades.map((t) => t.funding)),
  };
}

export function metricsOf(result: SimulationResult): Metrics {
  return {
    startEquity: result.startEquity,
    endEquity: result.endEquity,
    ...curveStats(stepsOf(result)),
    ...tradeStats(result.trades),
    // The simulation's totals: the same as its trades', since what is open at the end is closed.
    fees: result.fees,
    funding: result.funding,
  };
}

/**
 * The same figures per market phase (ADR 0044): each phase's candles stitched together, and the
 * trades opened in it. Phases with no candle are left out.
 */
export function phaseMetrics(result: SimulationResult): PhaseMetrics[] {
  const steps = stepsOf(result);
  return PHASES.flatMap((phase) => {
    const mine = steps.filter((s) => s.bar.phase === phase);
    if (mine.length === 0) return [];
    return [{ phase, ...curveStats(mine), ...tradeStats(result.trades.filter((t) => t.phase === phase)) }];
  });
}

/** The equity at the close of each day, after a first point at the start. */
export function dailyCurve(result: SimulationResult, barMs: number): CurvePoint[] {
  const [first] = result.bars;
  if (first === undefined) return [];
  const points: CurvePoint[] = [{ time: first.start, equity: result.startEquity }];
  result.bars.forEach((bar, i) => {
    const close = bar.start + barMs;
    const next = result.bars[i + 1];
    const lastOfDay = next === undefined || Math.floor(next.start / DAY) !== Math.floor(bar.start / DAY);
    if (lastOfDay) points.push({ time: close, equity: bar.equity });
  });
  return points;
}
