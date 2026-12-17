import { CANDLE_SOURCES, decimal, type AssetId, type CandleSource, type FundingRate } from '@defigents/core';
import { finishStrategyRun, fundingHistory, marketCandleHistory, startStrategyRun, type Database } from '@defigents/db';
import type { BacktestCandle, Timeframe } from '@defigents/strategies';
import type { BacktestStore, RunRecord } from './jobs/backtest.ts';

function sourceOf(value: string): CandleSource {
  const source = CANDLE_SOURCES.find((s) => s === value);
  if (source === undefined) throw new Error(`Unknown candle source: ${value}`);
  return source;
}

/** BacktestStore on Postgres: the market history of Agents 4-4 and the `strategy_runs` table. */
export class PostgresBacktestStore implements BacktestStore {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  async candles(market: AssetId, interval: Timeframe, from: Date, to: Date): Promise<BacktestCandle[]> {
    const rows = await marketCandleHistory(this.#db, market, interval, from, to);
    return rows.map((r) => ({
      start: r.start,
      open: decimal(r.open),
      high: decimal(r.high),
      low: decimal(r.low),
      close: decimal(r.close),
      volume: decimal(r.volume),
      source: sourceOf(r.source),
    }));
  }

  async funding(coin: string, from: Date, to: Date): Promise<FundingRate[]> {
    const rows = await fundingHistory(this.#db, coin, from, to);
    return rows.map((r) => ({ at: r.at, rate: decimal(r.rate) }));
  }

  start(id: string, run: RunRecord): Promise<boolean> {
    return startStrategyRun(this.#db, id, run);
  }

  finish(id: string, end: Parameters<BacktestStore['finish']>[1]): Promise<boolean> {
    return finishStrategyRun(this.#db, id, end);
  }
}
