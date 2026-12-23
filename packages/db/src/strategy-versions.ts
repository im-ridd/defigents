import { and, desc, eq, sql } from 'drizzle-orm';
import type { Database, Transaction } from './client.ts';
import { withUser } from './context.ts';
import { strategyRuns, strategyVersions } from './schema/global.ts';

/**
 * The versions of the strategies and their stage (Agents 4-8, ADR 0044). Global table: read by
 * everyone, written only through the functions of `defigents_strategist`. Stages and results change
 * only for the platform's own account: for anyone else the functions write nothing.
 */
type Executor = Database | Transaction;

export type StrategyVersionRow = typeof strategyVersions.$inferSelect;

export function strategyVersionRows(db: Executor): Promise<StrategyVersionRow[]> {
  return db.select().from(strategyVersions);
}

/** Registers a version of the repository; true when it was new or its definition was updated. */
export async function registerStrategyVersion(
  db: Executor,
  strategy: string,
  version: number,
  definition: unknown,
): Promise<boolean> {
  const { rows } = await db.execute<{ written: boolean }>(
    sql`select app.register_strategy_version(${strategy}, ${version}::integer, ${JSON.stringify(definition)}::jsonb) as written`,
  );
  return rows[0]?.written ?? false;
}

export interface StrategyStageChange {
  readonly strategy: string;
  readonly version: number;
  /** The stage the caller saw: when it is another by now, nothing changes. */
  readonly from: string;
  readonly to: string;
  /** The operator's results to save with it; null keeps those already saved. */
  readonly results: unknown;
}

/** Moves a version to the next stage, or retires it; false when nothing changed. */
export function setStrategyStage(db: Database, userId: string, change: StrategyStageChange): Promise<boolean> {
  const results = change.results === null ? null : JSON.stringify(change.results);
  return withUser(db, userId, async (tx) => {
    const { rows } = await tx.execute<{ written: boolean }>(
      sql`select app.set_strategy_stage(${change.strategy}, ${change.version}::integer, ${change.from}, ${change.to}, ${results}::jsonb) as written`,
    );
    return rows[0]?.written ?? false;
  });
}

export function saveStrategyResults(
  db: Database,
  userId: string,
  strategy: string,
  version: number,
  results: unknown,
): Promise<boolean> {
  return withUser(db, userId, async (tx) => {
    const { rows } = await tx.execute<{ written: boolean }>(
      sql`select app.save_strategy_results(${strategy}, ${version}::integer, ${JSON.stringify(results)}::jsonb) as written`,
    );
    return rows[0]?.written ?? false;
  });
}

export interface LatestRunRow {
  readonly strategy: string;
  readonly version: number;
  readonly params: unknown;
  readonly verifyFrom: Date;
  readonly periodTo: Date;
  readonly createdAt: Date;
  /** The verification's figures, without curves and trades. */
  readonly verification: unknown;
}

export interface RunCurveRow {
  readonly params: unknown;
  readonly createdAt: Date;
  /** The verification's equity at the end of each day (`{ time, equity }`), and what it started with. */
  readonly curve: unknown;
  readonly startEquity: string | null;
}

/** The curves of the newest completed backtest of a version on each market. */
export function latestRunCurves(db: Executor, strategy: string, version: number): Promise<RunCurveRow[]> {
  return db
    .selectDistinctOn([strategyRuns.market], {
      params: strategyRuns.params,
      createdAt: strategyRuns.createdAt,
      curve: sql<unknown>`${strategyRuns.report} #> '{verification,curve}'`,
      startEquity: sql<string | null>`${strategyRuns.report} #>> '{verification,metrics,startEquity}'`,
    })
    .from(strategyRuns)
    .where(and(eq(strategyRuns.status, 'done'), eq(strategyRuns.strategy, strategy), eq(strategyRuns.version, version)))
    .orderBy(strategyRuns.market, desc(strategyRuns.createdAt));
}

/** The newest completed backtest of each version on each market. */
export function latestStrategyRuns(db: Executor): Promise<LatestRunRow[]> {
  return db
    .selectDistinctOn([strategyRuns.strategy, strategyRuns.version, strategyRuns.market], {
      strategy: strategyRuns.strategy,
      version: strategyRuns.version,
      params: strategyRuns.params,
      verifyFrom: strategyRuns.verifyFrom,
      periodTo: strategyRuns.periodTo,
      createdAt: strategyRuns.createdAt,
      verification: sql<unknown>`${strategyRuns.report} #> '{verification,metrics}'`,
    })
    .from(strategyRuns)
    .where(eq(strategyRuns.status, 'done'))
    .orderBy(strategyRuns.strategy, strategyRuns.version, strategyRuns.market, desc(strategyRuns.createdAt));
}
