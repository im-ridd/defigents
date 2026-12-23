import type { StrategyResults } from '@defigents/api-contract';
import { decimal } from '@defigents/core';
import { describe, expect, it } from 'vitest';
import { backtestCurve, botsCurve, MAX_CURVE_POINTS, thinned, withCurves, type BotDay } from './strategy-curves.ts';

const at = (iso: string): number => Date.parse(iso);
const day = (bot: string, date: string, equity: string, over: Partial<BotDay> = {}): BotDay => ({
  bot,
  mode: 'paper',
  budget: '1000',
  day: date,
  equity,
  ...over,
});

describe('the curves of a strategy’s results', () => {
  it('reads a backtest’s as the return at the end of each day', () => {
    const curve = [
      { time: at('2026-01-01T00:00:00Z'), equity: '500' },
      { time: at('2026-01-02T00:00:00Z'), equity: '510' },
      { time: at('2026-01-03T00:00:00Z'), equity: '475' },
      { time: at('2026-01-03T12:00:00Z'), equity: '480' },
    ];
    expect(backtestCurve({ curve, startEquity: '500' })).toEqual([
      { day: '2025-12-31', value: 0 },
      { day: '2026-01-01', value: 0.02 },
      { day: '2026-01-02', value: -0.05 },
      { day: '2026-01-03', value: -0.04 },
    ]);
    expect(backtestCurve({ curve: null, startEquity: '500' })).toEqual([]);
    expect(backtestCurve({ curve, startEquity: null })).toEqual([]);
  });

  it('counts the bots as one over all their budgets, a stopped one with its last result', () => {
    const days = [
      day('b', '2026-01-02', '3300', { budget: '3000' }),
      day('a', '2026-01-01', '1040'),
      day('a', '2026-01-02', '980'),
      day('b', '2026-01-04', '3100', { budget: '3000' }),
    ];
    // A third bot of 1000 without a point yet made nothing: its budget still counts.
    expect(botsCurve(days, '5000')).toEqual([
      { day: '2025-12-31', value: 0 },
      { day: '2026-01-01', value: 0.008 },
      { day: '2026-01-02', value: 0.056 },
      { day: '2026-01-04', value: 0.016 },
    ]);
    expect(botsCurve([], '0')).toEqual([]);
  });

  it('keeps the ends of a long one', () => {
    const long = Array.from({ length: 1000 }, (_, i) => ({ day: '2026-01-01', value: i }));
    const kept = thinned(long);
    expect(kept).toHaveLength(MAX_CURVE_POINTS);
    expect([kept.at(0)?.value, kept.at(-1)?.value]).toEqual([0, 999]);
    expect(thinned(long.slice(0, 5))).toHaveLength(5);
  });

  it('gives each backtest the curve of its own run, and each mode its bots', () => {
    const ranAt = '2026-01-05T10:00:00.000Z';
    const backtest = {
      risk: 'medium',
      sides: 'both',
      verifyFrom: ranAt,
      periodTo: ranAt,
      ranAt,
      totalReturn: 0.1,
      maxDrawdown: 0,
      sharpe: null,
      winRate: null,
      trades: 0,
    } as const;
    const run = { bots: 1, active: 1, days: 2, trades: 0, wins: 0, budget: decimal('1000'), result: decimal('0') };
    const results: StrategyResults = {
      backtests: [
        { ...backtest, market: 'BTC' },
        { ...backtest, market: 'ETH' },
      ],
      paper: run,
      live: run,
    };
    const curve = [{ time: at('2026-01-02T00:00:00Z'), equity: '110' }];
    const rows = [
      { params: { market: 'BTC' }, createdAt: new Date(ranAt), curve, startEquity: '100' },
      // A newer run than the one the figures are of.
      { params: { market: 'ETH' }, createdAt: new Date('2026-01-06T00:00:00Z'), curve, startEquity: '100' },
    ];
    const saved = withCurves(results, rows, [
      day('a', '2026-01-01', '1010'),
      day('l', '2026-01-01', '900', { mode: 'live' }),
    ]);
    expect(saved.backtests.map((b) => b.curve)).toEqual([[{ day: '2026-01-01', value: 0.1 }], []]);
    expect(saved.paper.curve.at(-1)?.value).toBeCloseTo(0.01, 4);
    expect(saved.live.curve.at(-1)?.value).toBeCloseTo(-0.1, 4);
  });
});
