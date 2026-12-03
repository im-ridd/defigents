import type { AssetId, CandleInterval, ChartAsset, DecimalString } from '@defigents/core';
import { decimal } from '@defigents/core';
import { schema, upsertPriceCandles, type CandleRecord, type Database } from '@defigents/db';
import { and, eq, inArray, max, sql } from 'drizzle-orm';

/** An asset to chart, with today's price to check the candles against. */
export interface PricedChartAsset extends ChartAsset {
  readonly priceUsd: DecimalString;
}

/** What the candle refresh needs from storage (ADR 0021); tests use an in-memory one. */
export interface CandleStore {
  /** Assets not judged spam, with a price today, seen in a wallet since `since`. */
  chartAssets(since: Date): Promise<PricedChartAsset[]>;
  /** Start of the newest candle stored per asset; assets without candles are absent. */
  newestCandles(assets: readonly AssetId[], interval: CandleInterval): Promise<Map<AssetId, Date>>;
  saveCandles(source: string, candles: readonly CandleRecord[]): Promise<number>;
}

/** CandleStore on Postgres: global tables only (assets, prices, candles), no tenant data. */
export class PostgresCandleStore implements CandleStore {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  async chartAssets(since: Date): Promise<PricedChartAsset[]> {
    const { assets, latestPrices } = schema;
    const rows = await this.#db
      .select({ id: assets.id, symbol: assets.symbol, usd: latestPrices.usd })
      .from(assets)
      .innerJoin(latestPrices, eq(latestPrices.assetId, assets.id))
      .where(and(sql`${assets.spam} IS DISTINCT FROM true`, sql`${assets.updatedAt} >= ${since}`));
    return rows.map((r) => ({ asset: r.id as AssetId, symbol: r.symbol, priceUsd: decimal(r.usd) }));
  }

  async newestCandles(assets: readonly AssetId[], interval: CandleInterval): Promise<Map<AssetId, Date>> {
    if (assets.length === 0) return new Map();
    const { priceCandles } = schema;
    const rows = await this.#db
      .select({ asset: priceCandles.assetId, newest: max(priceCandles.startAt) })
      .from(priceCandles)
      .where(and(eq(priceCandles.interval, interval), inArray(priceCandles.assetId, [...assets])))
      .groupBy(priceCandles.assetId);
    return new Map(rows.flatMap((r) => (r.newest === null ? [] : [[r.asset as AssetId, r.newest] as const])));
  }

  saveCandles(source: string, candles: readonly CandleRecord[]): Promise<number> {
    return upsertPriceCandles(this.#db, source, candles);
  }
}
