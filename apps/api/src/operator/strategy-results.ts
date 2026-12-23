import { backtestMetrics, strategyBacktestResult, type StrategyResults } from '@defigents/api-contract';
import { addDecimals, decimal } from '@defigents/core';
import { schema, withTenant, type Database, type LatestRunRow, type TenantContext } from '@defigents/db';
import type { RunMode, StageEvidence } from '@defigents/strategies';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import type { CatalogEntry } from '../agents/strategy-catalog.ts';
import type { BotDay } from './strategy-curves.ts';

/**
 * How a strategy's version did on the operator's side (Agents 4-8): the newest backtest of each
 * market, and every bot of the operator's workspaces in paper and live, the stopped ones included.
 */

const { bots, botEquity, botTrades } = schema;

/** The bots of one workspace with a version, in one mode. */
export interface RunFigures {
  readonly strategy: string;
  readonly version: number;
  readonly mode: RunMode;
  readonly bots: number;
  readonly active: number;
  readonly days: number;
  readonly trades: number;
  readonly wins: number;
  readonly budget: string;
  readonly result: string;
}

const figuresRow = z.object({
  strategy: z.string(),
  version: z.number().int(),
  mode: z.enum(['paper', 'live']),
  bots: z.number().int(),
  active: z.number().int(),
  days: z.coerce.number(),
  trades: z.number().int(),
  wins: z.number().int(),
  budget: z.string(),
  result: z.string(),
});

const botDayRow = z.object({
  bot: z.string(),
  mode: z.enum(['paper', 'live']),
  budget: z.string(),
  day: z.iso.date(),
  equity: z.string(),
});

export class StrategyResultsRepository {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  /** A bot's result is its last equity less its budget; one without a point yet made nothing. */
  figures(ctx: TenantContext): Promise<RunFigures[]> {
    return withTenant(this.#db, ctx, async (tx) => {
      const { rows } = await tx.execute(sql`
        SELECT b.strategy, b.version, b.mode, count(*)::int AS bots,
               (count(*) FILTER (WHERE b.status <> 'stopped'))::int AS active,
               max(extract(epoch FROM coalesce(b.stopped_at, now()) - b.created_at)) / 86400 AS days,
               sum(t.trades)::int AS trades, sum(t.wins)::int AS wins,
               sum((b.params ->> 'budget')::numeric)::text AS budget,
               sum(coalesce(e.equity - (b.params ->> 'budget')::numeric, 0))::text AS result
          FROM ${bots} b
          LEFT JOIN LATERAL (SELECT q.equity FROM ${botEquity} q WHERE q.bot_id = b.id ORDER BY q.at DESC LIMIT 1) e
            ON true
          CROSS JOIN LATERAL (SELECT count(*) AS trades, count(*) FILTER (WHERE c.net > 0) AS wins
                                FROM ${botTrades} c WHERE c.bot_id = b.id) t
         GROUP BY b.strategy, b.version, b.mode`);
      return z.array(figuresRow).parse(rows);
    });
  }

  /** The last equity of each day (UTC) of the workspace's bots with a version, for its curves. */
  days(ctx: TenantContext, strategy: string, version: number): Promise<BotDay[]> {
    return withTenant(this.#db, ctx, async (tx) => {
      const { rows } = await tx.execute(sql`
        SELECT DISTINCT ON (b.id, day) b.id AS bot, b.mode, b.params ->> 'budget' AS budget,
               to_char(e.at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS day, e.equity::text AS equity
          FROM ${bots} b JOIN ${botEquity} e ON e.bot_id = b.id
         WHERE b.strategy = ${strategy} AND b.version = ${version}
         ORDER BY b.id, day, e.at DESC`);
      return z.array(botDayRow).parse(rows);
    });
  }
}

const NOTHING = { bots: 0, active: 0, days: 0, trades: 0, wins: 0, budget: decimal('0'), result: decimal('0') };

/** A version's bots in a mode, over all the operator's workspaces. */
function runsOf({ definition }: CatalogEntry, figures: readonly RunFigures[], mode: RunMode): StrategyResults['paper'] {
  return figures
    .filter((f) => f.strategy === definition.id && f.version === definition.version && f.mode === mode)
    .reduce(
      (sum, f) => ({
        bots: sum.bots + f.bots,
        active: sum.active + f.active,
        days: Math.max(sum.days, f.days),
        trades: sum.trades + f.trades,
        wins: sum.wins + f.wins,
        budget: addDecimals(sum.budget, decimal(f.budget)),
        result: addDecimals(sum.result, decimal(f.result)),
      }),
      NOTHING,
    );
}

const runParams = strategyBacktestResult.pick({ market: true, risk: true, sides: true });

/** The backtests of the version as it is written now: those before its last change are of another. */
function backtestsOf({ definition, row }: CatalogEntry, runs: readonly LatestRunRow[]): StrategyResults['backtests'] {
  const since = row?.definitionAt?.getTime() ?? 0;
  return runs
    .filter((r) => r.strategy === definition.id && r.version === definition.version && r.createdAt.getTime() >= since)
    .flatMap((run) => {
      const params = runParams.safeParse(run.params);
      const metrics = backtestMetrics.safeParse(run.verification);
      if (!params.success || !metrics.success) return [];
      const { totalReturn, maxDrawdown, sharpe, winRate, trades } = metrics.data;
      return [
        {
          ...params.data,
          verifyFrom: run.verifyFrom.toISOString(),
          periodTo: run.periodTo.toISOString(),
          ranAt: run.createdAt.toISOString(),
          totalReturn,
          maxDrawdown,
          sharpe,
          winRate,
          trades,
        },
      ];
    });
}

export function strategyResultsOf(
  entry: CatalogEntry,
  figures: readonly RunFigures[],
  runs: readonly LatestRunRow[],
): StrategyResults {
  return {
    backtests: backtestsOf(entry, runs),
    paper: runsOf(entry, figures, 'paper'),
    live: runsOf(entry, figures, 'live'),
  };
}

export function evidenceOf(entry: CatalogEntry, results: StrategyResults): StageEvidence {
  return {
    paperOnly: entry.definition.paperOnly,
    changed: entry.changed,
    markets: entry.definition.params.markets,
    backtested: results.backtests.map((b) => b.market),
    paper: results.paper,
    live: results.live,
  };
}
