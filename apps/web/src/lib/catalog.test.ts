import type { CatalogStrategy } from '@defigents/api-contract';
import { describe, expect, it } from 'vitest';
import {
  curveDrawdown,
  curvePoints,
  everyCandle,
  howItTrades,
  shownResult,
  strategyHref,
  testedMarkets,
} from './catalog.ts';

const CURVE = [
  { day: '2026-01-01', value: 0 },
  { day: '2026-01-02', value: 0.25 },
  { day: '2026-01-03', value: 0 },
  { day: '2026-01-04', value: 0.1 },
];
const BACKTEST = {
  market: 'ETH',
  risk: 'medium' as const,
  sides: 'both' as const,
  verifyFrom: '2025-01-01T00:00:00.000Z',
  periodTo: '2026-01-01T00:00:00.000Z',
  totalReturn: 0.184,
  maxDrawdown: 0.096,
  sharpe: 1.1,
  winRate: 0.43,
  trades: 14,
  curve: CURVE,
};
const STRATEGY: CatalogStrategy = {
  id: 'trend-following',
  version: 1,
  name: 'Trend following',
  summary: 'Follows the trend.',
  timeframe: '4h',
  markets: ['BTC', 'ETH'],
  budget: { min: '50', max: '5000' },
  risk: 'medium',
  sides: ['both', 'long', 'short'],
  defaultSides: 'both',
  paperOnly: false,
  stage: 'published',
  modes: ['paper', 'live'],
  phases: ['bull', 'bear'],
  limits: {
    dailyLoss: 0.05,
    totalLoss: 0.25,
    risk: {
      low: { perTrade: 0.005, leverage: 2 },
      medium: { perTrade: 0.01, leverage: 3 },
      high: { perTrade: 0.015, leverage: 3 },
    },
  },
  publishedAt: '2026-12-20T10:00:00.000Z',
  results: {
    savedAt: '2026-12-20T10:00:00.000Z',
    backtests: [BACKTEST],
    paper: { days: 9, trades: 4, wins: 1, totalReturn: 0.1, curve: CURVE },
    live: null,
  },
};

describe('the results of the catalog', () => {
  it('shows the backtest of a market, by default the first one tested', () => {
    expect(testedMarkets(STRATEGY)).toEqual(['ETH']);
    expect(shownResult(STRATEGY, 'backtest')).toMatchObject({ totalReturn: 0.184, won: 0.43, sharpe: 1.1, days: null });
    expect(shownResult(STRATEGY, 'backtest', 'BTC')).toBeNull();
  });

  it('shows the operator’s bots with the fall their curve tells', () => {
    const paper = shownResult(STRATEGY, 'paper');
    expect(paper).toMatchObject({ trades: 4, won: 0.25, sharpe: null, days: 9 });
    expect(paper?.maxDrawdown).toBeCloseTo(0.2);
    expect(shownResult(STRATEGY, 'live')).toBeNull();
    expect(shownResult({ ...STRATEGY, results: null }, 'paper')).toBeNull();
  });

  it('has no fall without a curve, nor a share won without trades', () => {
    expect(curveDrawdown([])).toBeNull();
    const run = { days: 0, trades: 0, wins: 0, totalReturn: 0, curve: [] };
    const results = { savedAt: '2026-12-20T10:00:00.000Z', backtests: [], paper: run, live: null };
    expect(shownResult({ ...STRATEGY, results }, 'paper')).toMatchObject({ won: null, maxDrawdown: null });
    expect(testedMarkets({ ...STRATEGY, results })).toEqual([]);
  });

  it('puts each day of the curve at its noon', () => {
    expect(curvePoints(CURVE)[1]).toEqual({ ts: '2026-01-02T12:00:00.000Z', value: '0.25' });
  });
});

describe('how a strategy trades', () => {
  it('says it in words, at its own risk level', () => {
    expect(howItTrades(STRATEGY).map((f) => f.value)).toEqual([
      'BTC or ETH perps',
      'Every 4 hours',
      'Long and short',
      'Rising or falling markets',
      'About 1% of the budget',
      'Up to 3x',
      '−5% in a day, −25% in all',
    ]);
  });

  it('reads the timeframe, and links to the version’s page', () => {
    expect([everyCandle('1h'), everyCandle('15m'), everyCandle('1d'), everyCandle('odd')]).toEqual([
      'Every hour',
      'Every 15 minutes',
      'Every day',
      'On odd candles',
    ]);
    expect(strategyHref(STRATEGY)).toBe('/agents/strategy?id=trend-following&v=1');
  });
});
