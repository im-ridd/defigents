import {
  DomainError,
  HYPERLIQUID,
  perpAssetId,
  type AssetId,
  type DailyClose,
  type FundingRate,
  type Instrument,
} from '@defigents/core';
import type { BacktestRequest } from '@defigents/jobs';
import {
  catalogStrategy,
  costModelSchema,
  HYPERLIQUID_BASE_COSTS,
  parseBotParams,
  runBacktest,
  splitPeriod,
  timeframeMs,
  type BacktestCandle,
  type BacktestPeriod,
  type BacktestReport,
  type CostModel,
  type Timeframe,
} from '@defigents/strategies';
import { errorText, log } from '../log.ts';

/**
 * A backtest of a strategy of the catalog (Agents 4-5, ADR 0044): the history from the database
 * (Agents 4-4), the market's rules from the venue, the run recorded in `strategy_runs` when it
 * starts and when it ends. The same path serves the operator page (a job) and the command line.
 */

/** Candles read before the period on top of the warm-up, for the gaps a history may have. */
const WARMUP_MARGIN_BARS = 50;
/** Daily candles from the start of every history, for the regime. */
const HISTORY_START = new Date(Date.UTC(2017, 0, 1));

export interface BacktestStore {
  /** The market's candles of an interval between two starts (both included), oldest first. */
  candles(market: AssetId, interval: Timeframe, from: Date, to: Date): Promise<BacktestCandle[]>;
  /** The coin's hourly funding between two hours (both included), oldest first. */
  funding(coin: string, from: Date, to: Date): Promise<FundingRate[]>;
  start(id: string, run: RunRecord): Promise<boolean>;
  finish(
    id: string,
    end: { status: 'done'; report: BacktestReport } | { status: 'failed'; error: string },
  ): Promise<boolean>;
}

export interface RunRecord {
  readonly strategy: string;
  readonly version: number;
  readonly market: string;
  readonly timeframe: Timeframe;
  readonly params: unknown;
  readonly costs: CostModel;
  readonly periodFrom: Date;
  readonly verifyFrom: Date;
  readonly periodTo: Date;
  readonly origin: 'operator' | 'cli';
}

export interface BacktestDeps {
  readonly store: BacktestStore;
  /** The venue's perps with their rules (lot, tick, leverage). */
  readonly instruments: () => Promise<readonly Instrument[]>;
}

export type BacktestOutcome =
  { readonly status: 'done'; readonly report: BacktestReport } | { readonly status: 'failed'; readonly error: string };

function periodOf(request: BacktestRequest): BacktestPeriod {
  const from = Date.parse(request.from);
  const to = Date.parse(request.to);
  if (request.verifyFrom === undefined) return splitPeriod(from, to);
  return { from, verifyFrom: Date.parse(request.verifyFrom), to };
}

async function history(
  store: BacktestStore,
  market: AssetId,
  coin: string,
  timeframe: Timeframe,
  window: { readonly start: Date; readonly to: Date },
) {
  const btc = perpAssetId(HYPERLIQUID, 'BTC');
  const daily = (asset: AssetId): Promise<DailyClose[]> =>
    store
      .candles(asset, '1d', HISTORY_START, window.to)
      .then((rows) => rows.map((r) => ({ start: r.start, close: r.close })));
  const [candles, funding, marketDaily, btcDaily] = await Promise.all([
    store.candles(market, timeframe, window.start, window.to),
    store.funding(coin, window.start, window.to),
    daily(market),
    market === btc ? Promise.resolve(null) : daily(btc),
  ]);
  return { candles, funding, daily: { market: marketDaily, btc: btcDaily ?? marketDaily } };
}

/** A failure the operator can read: a domain error says what was wrong, anything else stays in the log. */
function failureText(error: unknown): string {
  return error instanceof DomainError ? error.message : 'The backtest failed: see the worker log';
}

/**
 * Runs a backtest and records it. A request the catalog or the history cannot serve is a failed
 * run with its reason, not a failed job.
 */
export async function runStrategyBacktest(
  request: BacktestRequest,
  origin: 'operator' | 'cli',
  deps: BacktestDeps,
): Promise<BacktestOutcome> {
  const { store } = deps;
  const compiled = catalogStrategy(request.strategy, request.version);
  const { definition } = compiled;
  const params = parseBotParams(definition, {
    market: request.market,
    budget: request.budget,
    risk: request.risk,
    sides: request.sides,
  });
  const market = perpAssetId(HYPERLIQUID, params.market);
  const period = periodOf(request);
  const costs = costModelSchema.parse(HYPERLIQUID_BASE_COSTS);
  const started = await store.start(request.runId, {
    strategy: definition.id,
    version: definition.version,
    market,
    timeframe: definition.timeframe,
    params,
    costs,
    periodFrom: new Date(period.from),
    verifyFrom: new Date(period.verifyFrom),
    periodTo: new Date(period.to),
    origin,
  });
  if (!started) return { status: 'failed', error: 'This run was already recorded' };
  try {
    const instrument = (await deps.instruments()).find((i) => i.market === market && i.kind === 'perp');
    if (instrument === undefined) throw new BacktestMarketError(`${params.market} is not a perp of the venue`);
    const barMs = timeframeMs(definition.timeframe);
    const start = new Date(period.from - (compiled.warmupBars + WARMUP_MARGIN_BARS) * barMs);
    // Candles and hours start before the end of the period.
    const to = new Date(period.to - 1);
    const data = await history(store, market, params.market, definition.timeframe, { start, to });
    const report = runBacktest({ compiled, params, instrument, history: data, period, costs });
    await store.finish(request.runId, { status: 'done', report });
    return { status: 'done', report };
  } catch (error) {
    const text = failureText(error);
    if (!(error instanceof DomainError)) {
      log.error('backtest failed', { runId: request.runId, error: errorText(error) });
    }
    await store.finish(request.runId, { status: 'failed', error: text });
    return { status: 'failed', error: text };
  }
}

/** The market of a backtest is not one the venue lists. */
export class BacktestMarketError extends DomainError {
  readonly code = 'BACKTEST_MARKET';
}
