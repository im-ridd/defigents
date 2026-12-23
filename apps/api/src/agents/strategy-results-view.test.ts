import { catalogStrategy, type StrategyDefinition } from '@defigents/strategies';
import { describe, expect, it } from 'vitest';
import type { CatalogEntry } from './strategy-catalog.ts';
import { versionRow } from './strategy-fixtures.test-support.ts';
import { strategyCatalogView } from './strategy-results-view.ts';

const V1 = catalogStrategy('trend-following', 1).definition;
const AT = new Date('2026-12-23T00:00:00Z');

function entry(version: number, stage: CatalogEntry['stage'], results: unknown = null): CatalogEntry {
  const definition: StrategyDefinition = { ...V1, version };
  const row = versionRow({ version, stage, results, resultsAt: results === null ? null : AT });
  return { definition, stage, changed: false, row };
}

const none = { bots: 0, active: 0, days: 0, trades: 0, wins: 0, budget: '0', result: '0' };
/** As 4-8 saved them: without curves. */
const OLD = {
  backtests: [
    {
      market: 'BTC',
      risk: 'medium',
      sides: 'both',
      verifyFrom: '2025-01-01T00:00:00.000Z',
      periodTo: '2026-01-01T00:00:00.000Z',
      ranAt: '2026-01-02T00:00:00.000Z',
      totalReturn: 0.1,
      maxDrawdown: 0.05,
      sharpe: 1.1,
      trades: 12,
    },
  ],
  paper: { bots: 2, active: 1, days: 9.7, trades: 4, wins: 1, budget: '3000', result: '-17.77' },
  live: none,
};

describe('the users’ catalog of strategies', () => {
  it('gives the operator’s results as shares, also those saved before the curves', () => {
    const [strategy] = strategyCatalogView([entry(1, 'published', OLD)], false);
    expect(strategy).toMatchObject({ publishedAt: AT.toISOString(), modes: ['paper', 'live'] });
    expect(strategy?.results).toEqual({
      savedAt: AT.toISOString(),
      backtests: [expect.objectContaining({ market: 'BTC', totalReturn: 0.1, winRate: null, curve: [] })],
      paper: { days: 9, trades: 4, wins: 1, totalReturn: -0.0059, curve: [] },
      live: null,
    });
    expect(strategy?.results?.backtests[0]).not.toHaveProperty('ranAt');
  });

  it('says what is at stake at each risk level, and when it stops opening', () => {
    const [strategy] = strategyCatalogView([entry(1, 'published')], false);
    expect(strategy?.results).toBeNull();
    expect(strategy?.limits).toEqual({
      dailyLoss: 0.05,
      totalLoss: 0.25,
      risk: {
        low: { perTrade: 0.005, leverage: 2 },
        medium: { perTrade: 0.01, leverage: 3 },
        high: { perTrade: 0.015, leverage: 3 },
      },
    });
  });

  it('shows only the newest published version, and to the operator those on trial too', () => {
    const entries = [entry(1, 'published'), entry(2, 'published'), entry(3, 'paper'), entry(4, 'draft')];
    const versions = (operator: boolean) => strategyCatalogView(entries, operator).map((s) => s.version);
    expect(versions(false)).toEqual([2]);
    expect(versions(true)).toEqual([2, 3]);
  });
});
