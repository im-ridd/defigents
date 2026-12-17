import { desc, eq, sql } from 'drizzle-orm';
import type { Database, Transaction } from './client.ts';
import { strategyRuns } from './schema/global.ts';

/**
 * The strategies' backtests (Agents 4-5, ADR 0044): a row when a run starts, completed when it
 * ends. Global table, written only through `app.record_strategy_run`.
 */
type Executor = Database | Transaction;

export interface StrategyRunStart {
  readonly strategy: string;
  readonly version: number;
  readonly market: string;
  readonly timeframe: string;
  readonly params: unknown;
  readonly costs: unknown;
  readonly periodFrom: Date;
  readonly verifyFrom: Date;
  readonly periodTo: Date;
  readonly origin: 'operator' | 'cli';
}

export type StrategyRunEnd =
  { readonly status: 'done'; readonly report: unknown } | { readonly status: 'failed'; readonly error: string };

async function record(db: Executor, id: string, run: Record<string, unknown>): Promise<boolean> {
  const result = await db.execute<{ written: boolean }>(
    sql`select app.record_strategy_run(${id}::uuid, ${JSON.stringify(run)}::jsonb) as written`,
  );
  return result.rows[0]?.written ?? false;
}

/** Records a run that starts; false when one with that id already exists. */
export function startStrategyRun(db: Executor, id: string, run: StrategyRunStart): Promise<boolean> {
  return record(db, id, {
    status: 'running',
    strategy: run.strategy,
    version: run.version,
    market: run.market,
    timeframe: run.timeframe,
    params: run.params,
    costs: run.costs,
    period_from: run.periodFrom.toISOString(),
    verify_from: run.verifyFrom.toISOString(),
    period_to: run.periodTo.toISOString(),
    origin: run.origin,
  });
}

/** Records how a running run ended; false when it was not running. */
export function finishStrategyRun(db: Executor, id: string, end: StrategyRunEnd): Promise<boolean> {
  return record(db, id, end);
}

const SUMMARY = {
  id: strategyRuns.id,
  strategy: strategyRuns.strategy,
  version: strategyRuns.version,
  market: strategyRuns.market,
  timeframe: strategyRuns.timeframe,
  params: strategyRuns.params,
  costs: strategyRuns.costs,
  periodFrom: strategyRuns.periodFrom,
  verifyFrom: strategyRuns.verifyFrom,
  periodTo: strategyRuns.periodTo,
  status: strategyRuns.status,
  origin: strategyRuns.origin,
  error: strategyRuns.error,
  createdAt: strategyRuns.createdAt,
  finishedAt: strategyRuns.finishedAt,
};

export interface StrategyRunRow {
  readonly id: string;
  readonly strategy: string;
  readonly version: number;
  readonly market: string;
  readonly timeframe: string;
  readonly params: unknown;
  readonly costs: unknown;
  readonly periodFrom: Date;
  readonly verifyFrom: Date;
  readonly periodTo: Date;
  readonly status: string;
  readonly origin: string;
  readonly error: string | null;
  readonly createdAt: Date;
  readonly finishedAt: Date | null;
}

export interface StrategyRunSummaryRow extends StrategyRunRow {
  /** The verification's figures, without curves and trades. */
  readonly verification: unknown;
  readonly calibration: unknown;
}

/** The newest runs, with the figures of both parts (the report without its curves and trades). */
export function recentStrategyRuns(db: Executor, limit: number): Promise<StrategyRunSummaryRow[]> {
  return db
    .select({
      ...SUMMARY,
      calibration: sql<unknown>`${strategyRuns.report} #> '{calibration,metrics}'`,
      verification: sql<unknown>`${strategyRuns.report} #> '{verification,metrics}'`,
    })
    .from(strategyRuns)
    .orderBy(desc(strategyRuns.createdAt))
    .limit(limit);
}

/** One run with its whole report, or undefined. */
export async function strategyRun(
  db: Executor,
  id: string,
): Promise<(StrategyRunRow & { readonly report: unknown }) | undefined> {
  const [row] = await db
    .select({ ...SUMMARY, report: strategyRuns.report })
    .from(strategyRuns)
    .where(eq(strategyRuns.id, id));
  return row;
}
