import { gt, max, min, sql } from 'drizzle-orm';
import type { Database, Transaction } from './client.ts';
import { swapQuoteSamples } from './schema/global.ts';

/**
 * The comparison of the swap services (docs/piani/fase-swap.md, ADR 0056): every hour for a
 * week, then a few times a day, written by the worker. A global table: nothing here belongs to a workspace.
 */
type Executor = Database | Transaction;

/** What a service answered for one swap; amounts in base units, prices in dollars. */
export interface SwapQuoteSample {
  readonly provider: string;
  readonly sell: string;
  readonly buy: string;
  /** The size of the swap in dollars. */
  readonly usd: number;
  readonly askedAt: Date;
  readonly sellAmount: bigint;
  readonly sellPrice: string;
  readonly buyPrice: string;
  readonly appFeeBps: number;
  /** Null when there is no quote; then `missing` says why. */
  readonly expectedBuy: bigint | null;
  readonly minBuy: bigint | null;
  readonly seconds: number | null;
  readonly missing: string | null;
  readonly detail: string | null;
}

/** Saves the quotes of an hour, leaving alone those it already has; returns the rows written. */
export async function recordSwapQuotes(
  db: Executor,
  round: Date,
  samples: readonly SwapQuoteSample[],
): Promise<number> {
  const payload = samples.map((s) => ({
    provider: s.provider,
    sell_asset: s.sell,
    buy_asset: s.buy,
    usd: s.usd,
    asked_at: s.askedAt.toISOString(),
    sell_amount: s.sellAmount.toString(),
    sell_price: s.sellPrice,
    buy_price: s.buyPrice,
    app_fee_bps: s.appFeeBps,
    expected_buy: s.expectedBuy?.toString() ?? null,
    min_buy: s.minBuy?.toString() ?? null,
    seconds: s.seconds,
    missing: s.missing,
    detail: s.detail,
  }));
  const result = await db.execute<{ written: number }>(
    sql`select app.record_swap_quotes(${round.toISOString()}::timestamptz, ${JSON.stringify(payload)}::jsonb) as written`,
  );
  return result.rows[0]?.written ?? 0;
}

export interface SwapQuoteRounds {
  readonly first: Date;
  readonly last: Date;
}

/** The first and the last hour with quotes; undefined before any. */
export async function swapQuoteRounds(db: Executor): Promise<SwapQuoteRounds | undefined> {
  const q = swapQuoteSamples;
  const [row] = await db.select({ first: min(q.roundAt), last: max(q.roundAt) }).from(q);
  return row?.first && row.last ? { first: row.first, last: row.last } : undefined;
}

/** What a service answered for one swap over all the rounds. */
export interface SwapQuoteSummary {
  readonly provider: string;
  readonly sell: string;
  readonly buy: string;
  readonly usd: number;
  readonly appFeeBps: number;
  /** Base units, in its last round. */
  readonly sellAmount: bigint;
  /**
   * Base units delivered times their price, over base units sent times theirs: the median round and the
   * last round of all. Null without a quote.
   */
  readonly typical: string | null;
  readonly latest: string | null;
}

/** What the summary covers: the seven days up to the last round. */
const SUMMARY_DAYS = 7;

/** The last rounds in short, worked out by the database: a week of them is over thirty thousand rows. */
export async function swapQuoteSummaries(db: Executor): Promise<SwapQuoteSummary[]> {
  const q = swapQuoteSamples;
  const share = sql`${q.expectedBuy} * ${q.buyPrice} / (${q.sellAmount} * ${q.sellPrice})`;
  const lastRound = sql`(select max(${q.roundAt}) from ${q})`;
  const since = sql`${lastRound} - make_interval(days => ${SUMMARY_DAYS})`;
  const rows = await db
    .select({
      provider: q.provider,
      sell: q.sellAsset,
      buy: q.buyAsset,
      usd: q.usd,
      appFeeBps: q.appFeeBps,
      sellAmount: sql<string>`(array_agg(${q.sellAmount} order by ${q.roundAt} desc))[1]::text`,
      typical: sql<string | null>`(percentile_disc(0.5) within group (order by ${share}))::text`,
      latest: sql<string | null>`(max(${share}) filter (where ${q.roundAt} = ${lastRound}))::text`,
    })
    .from(q)
    .where(gt(q.roundAt, since))
    .groupBy(q.provider, q.sellAsset, q.buyAsset, q.usd, q.appFeeBps);
  return rows.map((row) => ({ ...row, sellAmount: BigInt(row.sellAmount) }));
}
