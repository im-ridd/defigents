import type { StrategyVersionRow } from '@defigents/db';

/** A row of `strategy_versions`, for the tests of the catalog. */
export function versionRow(over: Partial<StrategyVersionRow>): StrategyVersionRow {
  const at = new Date('2026-12-23T00:00:00Z');
  return {
    strategy: 'trend-following',
    version: 1,
    stage: 'paper',
    stageSince: at,
    definition: null,
    definitionAt: null,
    results: null,
    resultsAt: null,
    createdAt: at,
    publishedAt: over.stage === 'published' ? at : null,
    retiredAt: over.stage === 'retired' ? at : null,
    ...over,
  };
}
