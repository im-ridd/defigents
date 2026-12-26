import { max, min, sql } from 'drizzle-orm';
import type { Database, Transaction } from './client.ts';
import { swapQuoteSamples } from './schema/global.ts';

/**
 * The comparison of the swap services (docs/piani/fase-swap.md, ADR 0056): the quotes of a week, written
 * by the worker. A global table: nothing here belongs to a workspace.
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
