import { CANDLE_SOURCES, decimal, type AssetId, type CandleSource, type MarketCandleInterval } from '@defigents/core';
import { marketCandleHistory, type Database } from '@defigents/db';
import type { BacktestCandle } from '@defigents/strategies';
import type { CandleHistory } from './market-data.ts';

function sourceOf(value: string): CandleSource {
  const source = CANDLE_SOURCES.find((s) => s === value);
  if (source === undefined) throw new Error(`Unknown candle source: ${value}`);
  return source;
}

/** The stored candles of Agents 4-4 (global table, read by the app role): the bots' warm-up. */
export class PostgresCandleHistory implements CandleHistory {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  async candles(market: AssetId, interval: MarketCandleInterval, from: Date, to: Date): Promise<BacktestCandle[]> {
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
}
