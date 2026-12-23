import {
  catalogBacktest,
  savedStrategyResults,
  type CatalogRun,
  type CatalogStrategy,
  type SavedStrategyResults,
} from '@defigents/api-contract';
import type { StrategyVersionRow } from '@defigents/db';
import type { CatalogEntry } from './strategy-catalog.ts';
import { botStrategyView } from './strategy-view.ts';

/**
 * The users' catalog of strategies (Agents 4-9): what a workspace may start, with the results the
 * operator saved. What the operator's bots held and made stays out: only shares, days and counts.
 */

function runView(run: SavedStrategyResults['paper']): CatalogRun | null {
  const budget = Number(run.budget);
  if (run.bots === 0 || budget <= 0) return null;
  const { days, trades, wins, curve } = run;
  // As precise as the curve, which ends here.
  const totalReturn = Math.round((Number(run.result) / budget) * 10_000) / 10_000;
  return { days: Math.floor(days), trades, wins, totalReturn, curve };
}

function resultsView(row: StrategyVersionRow | null): CatalogStrategy['results'] {
  const saved = savedStrategyResults.safeParse(row?.results);
  if (!saved.success || !row?.resultsAt) return null;
  return {
    savedAt: row.resultsAt.toISOString(),
    backtests: saved.data.backtests.map((run) => catalogBacktest.parse(run)),
    paper: runView(saved.data.paper),
    live: runView(saved.data.live),
  };
}

/** A published version gives way to a newer published one; those on trial show next to it. */
function outdated({ definition, stage }: CatalogEntry, entries: readonly CatalogEntry[]): boolean {
  if (stage !== 'published') return false;
  return entries.some(
    (e) =>
      e.stage === 'published' &&
      !e.changed &&
      e.definition.id === definition.id &&
      e.definition.version > definition.version,
  );
}

export function strategyCatalogView(entries: readonly CatalogEntry[], operator: boolean): CatalogStrategy[] {
  return entries.flatMap((entry) => {
    const strategy = botStrategyView(entry, operator);
    if (strategy === null || outdated(entry, entries)) return [];
    const { row } = entry;
    return [{ ...strategy, publishedAt: row?.publishedAt?.toISOString() ?? null, results: resultsView(row) }];
  });
}
