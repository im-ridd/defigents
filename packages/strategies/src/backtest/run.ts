import { regimeSeries, type CandleSource, type DecimalString, type Instrument } from '@defigents/core';
import type { BotParams } from '../definition/params.ts';
import { timeframeMs, type Timeframe } from '../definition/timeframe.ts';
import { InvalidBacktestError } from '../errors.ts';
import { BtcSwings } from '../market/btc-swings.ts';
import type { DailyReadings } from '../market/readings.ts';
import type { CompiledStrategy } from '../strategy/compile.ts';
import type { EntryBlock } from '../strategy/events.ts';
import { bindStrategy, type BotStrategy } from '../strategy/step.ts';
import type { CostModel } from './costs.ts';
import type { BacktestCandle, BacktestHistory } from './history.ts';
import { dailyCurve, metricsOf, phaseMetrics, type CurvePoint, type Metrics, type PhaseMetrics } from './metrics.ts';
import { simulate, type BacktestTrade } from './simulator.ts';

/**
 * A backtest of one strategy version on one market (ADR 0044): the period is cut in two, a
 * calibration part (where the operator tunes the strategy) and a verification part after it (what
 * the catalog shows). Each part starts with the full budget and its own warm-up, so the
 * verification does not inherit a position or a result from the calibration.
 */

const DAY = 86_400_000;

/** Times are candle starts in milliseconds (UTC); `to` is excluded. */
export interface BacktestPeriod {
  readonly from: number;
  readonly verifyFrom: number;
  readonly to: number;
}

export interface BacktestRequest {
  readonly compiled: CompiledStrategy;
  /** The bot's parameters, already checked with `parseBotParams`. */
  readonly params: BotParams;
  readonly instrument: Instrument;
  readonly history: BacktestHistory;
  readonly period: BacktestPeriod;
  readonly costs: CostModel;
}

/** What the data of a part was, so the result can be read for what it is. */
export interface DataReport {
  readonly bars: number;
  /** Candles of each source. */
  readonly sources: Readonly<Record<CandleSource, number>>;
  /** Candles missing in the part (a gap in the history, or the part reaching past it). */
  readonly gaps: number;
  /** The strategy had fewer candles before the part than its warm-up asks. */
  readonly warmupShort: boolean;
  readonly fundingHours: number;
  readonly fundingMissing: number;
  readonly unfilled: number;
  readonly blocked: Readonly<Partial<Record<EntryBlock, number>>>;
}

export interface SegmentReport {
  readonly from: number;
  readonly to: number;
  readonly metrics: Metrics;
  readonly phases: readonly PhaseMetrics[];
  readonly curve: readonly CurvePoint[];
  readonly trades: readonly BacktestTrade[];
  readonly data: DataReport;
}

export interface BacktestReport {
  readonly strategy: {
    readonly id: string;
    readonly version: number;
    readonly name: string;
    readonly timeframe: Timeframe;
  };
  readonly market: string;
  readonly params: BotParams;
  readonly costs: CostModel;
  readonly calibration: SegmentReport;
  readonly verification: SegmentReport;
}

/**
 * The usual cut: the last `verifyShare` of the period (30% by default) is the verification, from
 * the start of a day.
 */
export function splitPeriod(from: number, to: number, verifyShare = 0.3): BacktestPeriod {
  const verifyFrom = Math.floor((to - (to - from) * verifyShare) / DAY) * DAY;
  return { from, verifyFrom, to };
}

const alignUp = (time: number, barMs: number): number => Math.ceil(time / barMs) * barMs;

function alignedPeriod(period: BacktestPeriod, barMs: number): BacktestPeriod {
  const aligned = {
    from: alignUp(period.from, barMs),
    verifyFrom: alignUp(period.verifyFrom, barMs),
    to: alignUp(period.to, barMs),
  };
  if (!(aligned.from < aligned.verifyFrom && aligned.verifyFrom < aligned.to)) {
    throw new InvalidBacktestError('The calibration and the verification must each cover at least one candle');
  }
  return aligned;
}

function firstAtOrAfter(candles: readonly BacktestCandle[], time: number): number {
  const index = candles.findIndex((c) => c.start.getTime() >= time);
  return index === -1 ? candles.length : index;
}

function gapsOf(traded: readonly BacktestCandle[], from: number, to: number, barMs: number): number {
  let gaps = 0;
  let expected = from;
  for (const candle of traded) {
    const start = candle.start.getTime();
    gaps += Math.max(0, (start - expected) / barMs);
    expected = start + barMs;
  }
  return gaps + Math.max(0, (to - expected) / barMs);
}

interface Shared extends DailyReadings {
  readonly request: BacktestRequest;
  readonly strategy: BotStrategy;
  readonly barMs: number;
  readonly funding: ReadonlyMap<number, DecimalString>;
}

function segment(shared: Shared, from: number, to: number): SegmentReport {
  const { request, strategy, barMs } = shared;
  const { candles } = request.history;
  const first = firstAtOrAfter(candles, from);
  const end = firstAtOrAfter(candles, to);
  const warmup = request.compiled.warmupBars;
  const start = Math.max(0, first - warmup);
  const result = simulate(
    {
      strategy,
      instrument: request.instrument,
      costs: request.costs,
      candles: candles.slice(start, end),
      funding: shared.funding,
      regimes: shared.regimes,
      btcSwings: shared.btcSwings,
      from,
      to,
    },
    barMs,
  );
  const traded = candles.slice(first, end);
  const sources: Record<CandleSource, number> = { hyperliquid: 0, binance: 0 };
  for (const candle of traded) sources[candle.source] += 1;
  return {
    from,
    to,
    metrics: metricsOf(result),
    phases: phaseMetrics(result),
    curve: dailyCurve(result, barMs),
    trades: result.trades,
    data: {
      bars: traded.length,
      sources,
      gaps: gapsOf(traded, from, to, barMs),
      warmupShort: first - start < warmup,
      fundingHours: result.fundingHours,
      fundingMissing: result.fundingMissing,
      unfilled: result.unfilled,
      blocked: result.blocked,
    },
  };
}

/** Runs the backtest: the calibration part, then the verification part, each on its own. */
export function runBacktest(request: BacktestRequest): BacktestReport {
  const { compiled, params, instrument, history } = request;
  const { definition } = compiled;
  const barMs = timeframeMs(definition.timeframe);
  const period = alignedPeriod(request.period, barMs);
  const inPeriod = history.candles.some((c) => c.start.getTime() >= period.from && c.start.getTime() < period.to);
  if (!inPeriod) throw new InvalidBacktestError('There are no candles of this market in the period');
  const shared: Shared = {
    request,
    strategy: bindStrategy(compiled, { params, instrument, bot: null }),
    barMs,
    funding: new Map(history.funding.map((f) => [f.at.getTime(), f.rate])),
    regimes: { market: regimeSeries(history.daily.market), btc: regimeSeries(history.daily.btc) },
    btcSwings: new BtcSwings(history.daily.btc),
  };
  return {
    strategy: {
      id: definition.id,
      version: definition.version,
      name: definition.name,
      timeframe: definition.timeframe,
    },
    market: params.market,
    params,
    costs: request.costs,
    calibration: segment(shared, period.from, period.verifyFrom),
    verification: segment(shared, period.verifyFrom, period.to),
  };
}
