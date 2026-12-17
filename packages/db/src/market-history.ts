import { and, asc, eq, gte, inArray, lte, max, min, sql } from 'drizzle-orm';
import type { Database, Transaction } from './client.ts';
import { marketCandles, marketMetrics } from './schema/global.ts';

/**
 * The history of the strategies' markets (Agents 4-4, ADR 0044): candles per source, and the
 * funding they paid (in `market_metrics`). Written by the worker, read by backtests and bots.
 * Global tables: nothing here belongs to a workspace.
 */
type Executor = Database | Transaction;

/** One series of candles: a market, its interval and whose candles they are. */
export interface CandleSeries {
  readonly market: string;
  readonly interval: string;
  readonly source: string;
}

export interface MarketCandleRecord {
  readonly start: Date;
  readonly open: string;
  readonly high: string;
  readonly low: string;
  readonly close: string;
  readonly volume: string;
}

/** A stored candle, with the source it came from. */
export interface MarketCandleRow extends MarketCandleRecord {
  readonly source: string;
}

const CANDLES_PER_CALL = 1000;

/**
 * Stores the closed candles of a series (an open one is left out by the database), replacing those
 * already there; returns the candles written.
 */
export async function recordMarketCandles(
  db: Executor,
  series: CandleSeries,
  candles: readonly MarketCandleRecord[],
): Promise<number> {
  let written = 0;
  for (let i = 0; i < candles.length; i += CANDLES_PER_CALL) {
    const payload = candles.slice(i, i + CANDLES_PER_CALL).map((c) => ({
      start_at: c.start.toISOString(),
      open: c.open,
      high: c.high,
      low: c.low,
      close: c.close,
      volume: c.volume,
    }));
    const result = await db.execute<{ written: number }>(
      sql`select app.record_market_candles(${series.source}, ${series.market}, ${series.interval}, ${JSON.stringify(payload)}::jsonb) as written`,
    );
    written += result.rows[0]?.written ?? 0;
  }
  return written;
}

/** The first and last candle stored of a series, or null when it has none. */
export async function marketCandleBounds(
  db: Executor,
  series: CandleSeries,
): Promise<{ readonly first: Date; readonly last: Date } | null> {
  const c = marketCandles;
  const [row] = await db
    .select({ first: min(c.startAt), last: max(c.startAt) })
    .from(c)
    .where(and(eq(c.market, series.market), eq(c.interval, series.interval), eq(c.source, series.source)));
  return row?.first && row.last ? { first: row.first, last: row.last } : null;
}

/** Sources in the order a history prefers them: the venue's own candles before the stand-in's. */
const SOURCE_RANK = sql`case ${marketCandles.source} when 'hyperliquid' then 0 else 1 end`;

/**
 * The candles of a market between two starts (both included), oldest first, one per start: the
 * venue's own where it has them, Binance's before its history (or in a gap of it). Each says its
 * source, so a backtest can tell which it used.
 */
export function marketCandleHistory(
  db: Executor,
  market: string,
  interval: string,
  from: Date,
  to: Date,
): Promise<MarketCandleRow[]> {
  const c = marketCandles;
  return db
    .selectDistinctOn([c.startAt], {
      start: c.startAt,
      open: c.open,
      high: c.high,
      low: c.low,
      close: c.close,
      volume: c.volume,
      source: c.source,
    })
    .from(c)
    .where(and(eq(c.market, market), eq(c.interval, interval), gte(c.startAt, from), lte(c.startAt, to)))
    .orderBy(asc(c.startAt), SOURCE_RANK);
}

/** The oldest hour of a market series (`funding` of a venue and coin), or null when it has none. */
export async function oldestMarketMetric(
  db: Executor,
  series: { readonly venue: string; readonly metric: string; readonly subject: string },
): Promise<Date | null> {
  const m = marketMetrics;
  const [row] = await db
    .select({ first: min(m.ts) })
    .from(m)
    .where(and(eq(m.venue, series.venue), eq(m.metric, series.metric), eq(m.subject, series.subject)));
  return row?.first ?? null;
}

/** An hour of funding, and whose rate it is. */
export interface FundingRow {
  readonly at: Date;
  readonly rate: string;
  readonly venue: string;
}

const FUNDING_RANK = sql`case ${marketMetrics.venue} when 'hyperliquid' then 0 else 1 end`;

/**
 * The hourly funding of a coin between two hours (both included), oldest first, one per hour: the
 * venue's own where it has it, Binance's (spread over its hours) before. For backtests.
 */
export function fundingHistory(db: Executor, coin: string, from: Date, to: Date): Promise<FundingRow[]> {
  const m = marketMetrics;
  return db
    .selectDistinctOn([m.ts], { at: m.ts, rate: m.value, venue: m.venue })
    .from(m)
    .where(
      and(
        eq(m.metric, 'funding'),
        eq(m.subject, coin),
        inArray(m.venue, ['hyperliquid', 'binance']),
        gte(m.ts, from),
        lte(m.ts, to),
      ),
    )
    .orderBy(asc(m.ts), FUNDING_RANK);
}
