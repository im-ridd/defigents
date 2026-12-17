import { decimal, decimalFromNumber, type DailyClose } from '@defigents/core';
import { describe, expect, it } from 'vitest';
import { parseBotParams } from '../definition/params.ts';
import { InvalidBacktestError } from '../errors.ts';
import { compileStrategy } from '../strategy/compile.ts';
import { BTC_PERP, crossDefinition, HOUR, START } from '../strategy/strategy-fixtures.test-support.ts';
import { HYPERLIQUID_BASE_COSTS } from './costs.ts';
import type { BacktestCandle, BacktestHistory } from './history.ts';
import { runBacktest, splitPeriod, type BacktestPeriod } from './run.ts';

const DAY = 86_400_000;
const DAYS = 10;

/** Hourly candles of a wave: a crossing of the averages every few hours. The first day from Binance. */
function wave(hours: number): BacktestCandle[] {
  return Array.from({ length: hours }, (_, i) => {
    const close = 100 + 10 * Math.sin(i / 6);
    const open = 100 + 10 * Math.sin((i - 1) / 6);
    const price = (n: number) => decimalFromNumber(Math.round(n * 10) / 10);
    return {
      start: new Date(START + i * HOUR),
      open: price(open),
      high: price(Math.max(open, close) + 0.5),
      low: price(Math.min(open, close) - 0.5),
      close: price(close),
      volume: decimal('1000'),
      source: i < 24 ? 'binance' : 'hyperliquid',
    };
  });
}

function history(candles: BacktestCandle[], daily: DailyClose[] = []): BacktestHistory {
  return { candles, funding: [], daily: { market: daily, btc: daily } };
}

function backtest(
  candles: BacktestCandle[],
  period: BacktestPeriod = splitPeriod(START, START + DAYS * DAY),
  daily: DailyClose[] = [],
) {
  const compiled = compileStrategy(crossDefinition());
  return runBacktest({
    compiled,
    params: parseBotParams(compiled.definition, { market: 'BTC', budget: '1000' }),
    instrument: BTC_PERP,
    history: history(candles, daily),
    period,
    costs: HYPERLIQUID_BASE_COSTS,
  });
}

describe('a backtest', () => {
  it('keeps the last 30% of the period for the verification, from the start of a day', () => {
    expect(splitPeriod(START, START + DAYS * DAY)).toEqual({
      from: START,
      verifyFrom: START + 7 * DAY,
      to: START + DAYS * DAY,
    });
  });

  it('runs the calibration and the verification apart, each from the full budget', () => {
    const report = backtest(wave(DAYS * 24));
    expect(report.strategy).toEqual({ id: 'test-cross', version: 1, name: 'Test cross', timeframe: '1h' });
    const { calibration, verification } = report;
    expect([calibration.from, calibration.to]).toEqual([START, START + 7 * DAY]);
    expect([verification.from, verification.to]).toEqual([START + 7 * DAY, START + DAYS * DAY]);
    expect(calibration.metrics.startEquity).toBe(decimal('1000'));
    expect(verification.metrics.startEquity).toBe(decimal('1000'));
    expect(calibration.trades.length).toBeGreaterThan(0);
    expect(verification.trades.length).toBeGreaterThan(0);
    // The verification's trades all open in it: nothing carried over from the calibration.
    expect(verification.trades.every((t) => t.openedAt >= START + 7 * DAY)).toBe(true);
    expect(verification.curve[0]).toEqual({ time: START + 7 * DAY, equity: decimal('1000') });
    // With no daily history the regime is unknown.
    expect(verification.phases.map((p) => p.phase)).toEqual(['unknown']);
  });

  it('reads the phase of each candle from the daily closes known before it', () => {
    // 240 days rising up to the day before the start: bull from the first candle.
    const daily = Array.from({ length: 240 }, (_, i) => ({
      start: new Date(START - (240 - i) * DAY),
      close: decimal(String(100 + i)),
    }));
    const { calibration } = backtest(wave(DAYS * 24), undefined, daily);
    expect(calibration.phases.map((p) => p.phase)).toEqual(['bull']);
    expect(calibration.trades.every((t) => t.phase === 'bull')).toBe(true);
  });

  it('says what the data was: sources, gaps, a short warm-up', () => {
    const candles = wave(DAYS * 24).filter((_, i) => i !== 200);
    const { calibration, verification } = backtest(candles);
    expect(calibration.data).toMatchObject({
      bars: 168,
      sources: { binance: 24, hyperliquid: 144 },
      gaps: 0,
      // Nothing before the start to warm up on.
      warmupShort: true,
    });
    expect(verification.data).toMatchObject({
      bars: 71,
      sources: { binance: 0, hyperliquid: 71 },
      gaps: 1,
      warmupShort: false,
      fundingMissing: expect.any(Number) as number,
    });
  });

  it('gives the same report twice: no clock, no randomness', () => {
    const candles = wave(DAYS * 24);
    expect(backtest(candles)).toEqual(backtest(candles));
  });

  it('refuses a period out of order, or without candles', () => {
    expect(() => backtest(wave(48), { from: START, verifyFrom: START, to: START + DAY })).toThrow(InvalidBacktestError);
    expect(() => backtest(wave(48), splitPeriod(START + 30 * DAY, START + 40 * DAY))).toThrow(InvalidBacktestError);
  });
});
