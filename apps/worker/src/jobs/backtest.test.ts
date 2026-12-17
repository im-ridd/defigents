import { randomUUID } from 'node:crypto';
import {
  decimal,
  decimalFromNumber,
  HYPERLIQUID,
  hyperliquidPriceRule,
  lotOfDecimals,
  perpAssetId,
  type AssetId,
  type Instrument,
} from '@defigents/core';
import type { BacktestRequest } from '@defigents/jobs';
import type { BacktestCandle, Timeframe } from '@defigents/strategies';
import { describe, expect, it } from 'vitest';
import { runStrategyBacktest, type BacktestStore, type RunRecord } from './backtest.ts';
import { backtestSummary } from './backtest-summary.ts';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const START = Date.UTC(2026, 0, 1);
const BTC = perpAssetId(HYPERLIQUID, 'BTC');

const INSTRUMENT: Instrument = {
  venue: HYPERLIQUID,
  market: BTC,
  symbol: 'BTC',
  venueRef: '0',
  kind: 'perp',
  lot: lotOfDecimals(5),
  price: hyperliquidPriceRule('perp', 5),
  minNotional: decimal('10'),
  maxLeverage: 40,
};

/** Candles of a rising market with waves on it, from START, every `interval`, for `days`. */
function wave(interval: number, days: number): BacktestCandle[] {
  const count = (days * DAY) / interval;
  return Array.from({ length: count }, (_, i) => {
    const at = (k: number) => 40_000 + ((k * interval) / DAY) * 150 + 4_000 * Math.sin((k * interval) / (5 * DAY));
    const open = at(i - 1);
    const close = at(i);
    const round = (n: number) => decimalFromNumber(Math.round(n));
    return {
      start: new Date(START + i * interval),
      open: round(open),
      high: round(Math.max(open, close) + 150),
      low: round(Math.min(open, close) - 150),
      close: round(close),
      volume: decimal('500'),
      source: 'hyperliquid',
    };
  });
}

class MemoryStore implements BacktestStore {
  readonly runs = new Map<string, { run: RunRecord; end?: unknown }>();
  readonly #candles: Record<string, BacktestCandle[]>;

  constructor(candles: Record<string, BacktestCandle[]>) {
    this.#candles = candles;
  }

  candles(market: AssetId, interval: Timeframe, from: Date, to: Date): Promise<BacktestCandle[]> {
    const all = market === BTC ? (this.#candles[interval] ?? []) : [];
    return Promise.resolve(all.filter((c) => c.start >= from && c.start <= to));
  }

  funding(): Promise<[]> {
    return Promise.resolve([]);
  }

  start(id: string, run: RunRecord): Promise<boolean> {
    if (this.runs.has(id)) return Promise.resolve(false);
    this.runs.set(id, { run });
    return Promise.resolve(true);
  }

  finish(id: string, end: unknown): Promise<boolean> {
    const run = this.runs.get(id);
    if (run === undefined) return Promise.resolve(false);
    this.runs.set(id, { ...run, end });
    return Promise.resolve(true);
  }
}

function request(overrides: Partial<BacktestRequest> = {}): BacktestRequest {
  return {
    runId: randomUUID(),
    strategy: 'trend-following',
    market: 'BTC',
    budget: '1000',
    from: new Date(START + 80 * DAY).toISOString(),
    to: new Date(START + 200 * DAY).toISOString(),
    ...overrides,
  };
}

const instruments = () => Promise.resolve([INSTRUMENT]);

describe('a backtest job', () => {
  it('runs a strategy of the catalog on the stored history and records the run and its report', async () => {
    const store = new MemoryStore({ '4h': wave(4 * HOUR, 200), '1d': wave(DAY, 200) });
    const input = request();
    const outcome = await runStrategyBacktest(input, 'operator', { store, instruments });
    expect(outcome.status).toBe('done');
    const recorded = store.runs.get(input.runId);
    expect(recorded?.run).toMatchObject({
      strategy: 'trend-following',
      version: 1,
      market: BTC,
      timeframe: '4h',
      origin: 'operator',
      params: { market: 'BTC', budget: '1000', risk: 'medium', sides: 'both' },
      // The last 30%: 36 of the 120 days.
      verifyFrom: new Date(START + 164 * DAY),
    });
    expect(recorded?.end).toMatchObject({ status: 'done' });
    if (outcome.status !== 'done') return;
    expect(outcome.report.calibration.data.warmupShort).toBe(false);
    expect(outcome.report.calibration.trades.length).toBeGreaterThan(0);
    expect(backtestSummary(outcome.report)[0]).toBe(
      'Trend following v1 on BTC (4h), budget 1000 USDC, risk medium, both',
    );
  });

  it('records a run the history cannot serve as failed, with the reason', async () => {
    const store = new MemoryStore({});
    const input = request();
    const outcome = await runStrategyBacktest(input, 'cli', { store, instruments });
    expect(outcome).toEqual({ status: 'failed', error: 'There are no candles of this market in the period' });
    expect(store.runs.get(input.runId)?.end).toEqual(outcome);
  });

  it('records a market the venue does not list as failed', async () => {
    const store = new MemoryStore({ '4h': wave(4 * HOUR, 200) });
    const outcome = await runStrategyBacktest(request(), 'cli', { store, instruments: () => Promise.resolve([]) });
    expect(outcome).toEqual({ status: 'failed', error: 'BTC is not a perp of the venue' });
  });

  it('does not run twice under the same id', async () => {
    const store = new MemoryStore({ '4h': wave(4 * HOUR, 200), '1d': wave(DAY, 200) });
    const input = request();
    await runStrategyBacktest(input, 'cli', { store, instruments });
    expect(await runStrategyBacktest(input, 'cli', { store, instruments })).toEqual({
      status: 'failed',
      error: 'This run was already recorded',
    });
  });
});
