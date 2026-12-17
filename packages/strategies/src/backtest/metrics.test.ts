import { decimal } from '@defigents/core';
import { describe, expect, it } from 'vitest';
import type { Phase } from './history.ts';
import { dailyCurve, metricsOf, phaseMetrics } from './metrics.ts';
import type { BacktestTrade, SimulationResult } from './simulator.ts';

const d = decimal;
const DAY = 86_400_000;
/** Monday 14 December 2026. */
const START = Date.UTC(2026, 11, 14);

function trade(net: string, phase: Phase): BacktestTrade {
  return {
    side: 'long',
    openedAt: START,
    closedAt: START,
    size: d('1'),
    entryPrice: d('100'),
    exitPrice: d('100'),
    gross: d(net),
    fees: d('0.5'),
    funding: d('0.25'),
    net: d(net),
    reason: 'exit',
    phase,
  };
}

/** Four daily candles: +10%, −10%, +10%, flat; bull, bull, bear, range; a position in the first three. */
const RESULT: SimulationResult = {
  startEquity: d('100'),
  endEquity: d('108.9'),
  bars: [
    { start: START, equity: d('110'), held: true, phase: 'bull', source: 'binance' },
    { start: START + DAY, equity: d('99'), held: true, phase: 'bull', source: 'hyperliquid' },
    { start: START + 2 * DAY, equity: d('108.9'), held: true, phase: 'bear', source: 'hyperliquid' },
    { start: START + 3 * DAY, equity: d('108.9'), held: false, phase: 'range', source: 'hyperliquid' },
  ],
  trades: [trade('10', 'bull'), trade('-11', 'bull'), trade('9.9', 'bear')],
  fees: d('1.5'),
  funding: d('0.75'),
  unfilled: 0,
  fundingHours: 72,
  fundingMissing: 0,
  blocked: {},
};

describe('the figures of a backtest', () => {
  it('measures the return, the drawdown, the daily Sharpe and Sortino, the exposure', () => {
    expect(metricsOf(RESULT)).toEqual({
      startEquity: d('100'),
      endEquity: d('108.9'),
      netProfit: d('8.9'),
      totalReturn: 0.089,
      // From 110 down to 99.
      maxDrawdown: 0.1,
      sharpe: 4.988623,
      sortino: 9.552487,
      exposure: 0.75,
      bars: 4,
      days: 4,
      trades: 3,
      winRate: 0.666667,
      // 19.9 won over 11 lost.
      profitFactor: 1.809091,
      fees: d('1.5'),
      funding: d('0.75'),
    });
  });

  it('gives the same figures per phase, on its candles stitched together and the trades opened in it', () => {
    const phases = phaseMetrics(RESULT);
    expect(phases.map((p) => p.phase)).toEqual(['bull', 'range', 'bear']);
    expect(phases[0]).toMatchObject({
      phase: 'bull',
      netProfit: d('-1'),
      totalReturn: -0.01,
      maxDrawdown: 0.1,
      exposure: 1,
      trades: 2,
      winRate: 0.5,
      profitFactor: 0.909091,
      fees: d('1'),
    });
    expect(phases[1]).toMatchObject({ phase: 'range', totalReturn: 0, exposure: 0, trades: 0, winRate: null });
    // No losing trade: no profit factor to give.
    expect(phases[2]).toMatchObject({ phase: 'bear', totalReturn: 0.1, trades: 1, winRate: 1, profitFactor: null });
  });

  it('has no Sharpe below two days, nor with a flat equity', () => {
    const one = { ...RESULT, bars: RESULT.bars.slice(0, 1), trades: [] };
    expect(metricsOf(one)).toMatchObject({ sharpe: null, sortino: null, winRate: null, profitFactor: null });
    const flat = {
      ...RESULT,
      bars: RESULT.bars.map((b) => ({ ...b, equity: d('100') })),
    };
    expect(metricsOf(flat)).toMatchObject({ sharpe: null, sortino: null, maxDrawdown: 0, totalReturn: 0 });
  });

  it('draws the equity at the close of each day, after the start', () => {
    const hourly: SimulationResult = {
      ...RESULT,
      bars: [
        { start: START, equity: d('101'), held: true, phase: 'bull', source: 'hyperliquid' },
        { start: START + DAY - 3_600_000, equity: d('102'), held: true, phase: 'bull', source: 'hyperliquid' },
        { start: START + DAY, equity: d('103'), held: false, phase: 'bull', source: 'hyperliquid' },
      ],
    };
    expect(dailyCurve(hourly, 3_600_000)).toEqual([
      { time: START, equity: d('100') },
      { time: START + DAY, equity: d('102') },
      { time: START + DAY + 3_600_000, equity: d('103') },
    ]);
  });
});
