import { randomUUID } from 'node:crypto';
import {
  backtestMetrics,
  backtestReport,
  backtestRunSummary,
  type BacktestLaunchBody,
  type BacktestLaunchResponse,
  type BacktestRunResponse,
  type BacktestRunSummary,
  type BacktestStrategy,
  type OperatorBacktestsResponse,
} from '@defigents/api-contract';
import type { StrategyRunRow, StrategyRunSummaryRow } from '@defigents/db';
import { backtestJobId, HISTORY_JOB, type BacktestRequest } from '@defigents/jobs';
import {
  catalogStrategy,
  compileStrategy,
  defaultSides,
  InvalidBacktestError,
  parseBotParams,
  sideChoices,
  STRATEGY_CATALOG,
} from '@defigents/strategies';
import type { SessionContext } from '../auth/session.ts';
import { NotFoundError } from '../errors.ts';

/**
 * Backtests on the operator page (Agents 4-5, ADR 0044): the API checks the request against the
 * catalog and hands it to the worker, which runs it and records it in `strategy_runs`; the page
 * reads the runs back. Only the platform's own account sees any of it.
 */

const DAY = 86_400_000;
/** No market history goes further back (Binance's perps start in 2019). */
const EARLIEST = Date.UTC(2017, 0, 1);
const RECENT_RUNS = 30;

/** Hands a backtest to the worker. */
export interface BacktestLauncher {
  launch(request: BacktestRequest): Promise<void>;
}

/** The subset of a BullMQ queue the launcher uses. */
export interface JobQueue {
  add(name: string, data: unknown, options: object): Promise<unknown>;
}

/** A job on the worker's history queue, kept a while when it fails so the admin page counts it. */
export class QueueBacktestLauncher implements BacktestLauncher {
  readonly #queue: JobQueue;

  constructor(queue: JobQueue) {
    this.#queue = queue;
  }

  async launch(request: BacktestRequest): Promise<void> {
    await this.#queue.add(HISTORY_JOB.runBacktest, request, {
      jobId: backtestJobId(request.runId),
      attempts: 1,
      removeOnComplete: true,
      removeOnFail: 50,
    });
  }
}

export interface BacktestRuns {
  recent(limit: number): Promise<StrategyRunSummaryRow[]>;
  one(id: string): Promise<(StrategyRunRow & { readonly report: unknown }) | undefined>;
}

export interface BacktestServiceDeps {
  readonly runs: BacktestRuns;
  /** Undefined where the API has no queue to the worker (development without Valkey). */
  readonly launcher: BacktestLauncher | undefined;
  readonly isOperator: (userId: string) => Promise<boolean>;
  readonly now?: () => Date;
  readonly newId?: () => string;
}

function strategies(): BacktestStrategy[] {
  return STRATEGY_CATALOG.map((input) => {
    const { definition } = compileStrategy(input);
    return {
      id: definition.id,
      version: definition.version,
      name: definition.name,
      summary: definition.summary,
      timeframe: definition.timeframe,
      markets: definition.params.markets,
      budget: definition.params.budget,
      risk: definition.params.risk.default,
      sides: [...sideChoices(definition)],
      defaultSides: defaultSides(definition),
    };
  });
}

function summaryOf(row: StrategyRunRow, figures?: { calibration: unknown; verification: unknown }): BacktestRunSummary {
  const metrics = (value: unknown) => {
    const parsed = backtestMetrics.safeParse(value);
    return parsed.success ? parsed.data : null;
  };
  const params = backtestRunSummary.shape.params.parse(row.params);
  return {
    id: row.id,
    strategy: row.strategy,
    version: row.version,
    market: params.market,
    timeframe: row.timeframe,
    params,
    periodFrom: row.periodFrom.toISOString(),
    verifyFrom: row.verifyFrom.toISOString(),
    periodTo: row.periodTo.toISOString(),
    status: backtestRunSummary.shape.status.parse(row.status),
    origin: backtestRunSummary.shape.origin.parse(row.origin),
    error: row.error,
    createdAt: row.createdAt.toISOString(),
    finishedAt: row.finishedAt?.toISOString() ?? null,
    calibration: metrics(figures?.calibration),
    verification: metrics(figures?.verification),
  };
}

const dayStart = (day: string): number => Date.parse(`${day}T00:00:00Z`);

/** The period as asked: in order, within the history, ending today at the latest. */
function checkPeriod(body: BacktestLaunchBody, now: Date): void {
  const from = dayStart(body.from);
  const to = dayStart(body.to);
  const today = Math.floor(now.getTime() / DAY) * DAY;
  if (from < EARLIEST) throw new InvalidBacktestError('The period starts in 2017 at the earliest');
  if (to > today) throw new InvalidBacktestError('The period ends today at the latest');
  if (to - from < 2 * DAY) throw new InvalidBacktestError('The period must cover at least two days');
  if (body.verifyFrom === undefined) return;
  const verifyFrom = dayStart(body.verifyFrom);
  if (verifyFrom <= from || verifyFrom >= to) {
    throw new InvalidBacktestError('The verification must start inside the period');
  }
}

export class BacktestService {
  readonly #deps: BacktestServiceDeps;
  readonly #now: () => Date;
  readonly #newId: () => string;

  constructor(deps: BacktestServiceDeps) {
    this.#deps = deps;
    this.#now = deps.now ?? (() => new Date());
    this.#newId = deps.newId ?? randomUUID;
  }

  async overview(session: SessionContext): Promise<OperatorBacktestsResponse> {
    await this.#operator(session);
    const rows = await this.#deps.runs.recent(RECENT_RUNS);
    return {
      available: this.#deps.launcher !== undefined,
      strategies: strategies(),
      runs: rows.map((row) => summaryOf(row, row)),
    };
  }

  /** Checks the request against the catalog and the history, then hands it to the worker. */
  async launch(session: SessionContext, body: BacktestLaunchBody): Promise<BacktestLaunchResponse> {
    await this.#operator(session);
    const { launcher } = this.#deps;
    if (launcher === undefined) throw new InvalidBacktestError('Backtests need the worker, which is not reachable');
    const compiled = catalogStrategy(body.strategy, body.version);
    const params = parseBotParams(compiled.definition, {
      market: body.market,
      budget: body.budget,
      risk: body.risk,
      sides: body.sides,
    });
    checkPeriod(body, this.#now());
    const runId = this.#newId();
    await launcher.launch({
      runId,
      strategy: compiled.definition.id,
      version: compiled.definition.version,
      market: params.market,
      budget: params.budget,
      risk: params.risk,
      sides: params.sides,
      from: new Date(dayStart(body.from)).toISOString(),
      to: new Date(dayStart(body.to)).toISOString(),
      verifyFrom: body.verifyFrom === undefined ? undefined : new Date(dayStart(body.verifyFrom)).toISOString(),
    });
    return { runId };
  }

  async run(session: SessionContext, id: string): Promise<BacktestRunResponse> {
    await this.#operator(session);
    const row = await this.#deps.runs.one(id);
    if (row === undefined) throw new NotFoundError('Backtest not found');
    const report = row.report === null ? null : backtestReport.parse(row.report);
    const figures = { calibration: report?.calibration.metrics, verification: report?.verification.metrics };
    return { ...summaryOf(row, figures), report };
  }

  async #operator(session: SessionContext): Promise<void> {
    if (!(await this.#deps.isOperator(session.userId))) throw new NotFoundError('Not found');
  }
}
