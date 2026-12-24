import { z } from 'zod';
import { isoDate, uuid } from './common.ts';
import { fundingTrialEvent, fundingTrialStatus } from './funding-trials.ts';
import { decimalString } from './portfolio.ts';

/**
 * The simulated baskets of coins on the operator page (Agents 7, ADR 0048): every Monday long the coins
 * with the lowest funding and short the ones with the highest, with no real money. Amounts are exact
 * decimals in USDC, shares plain numbers (0.12 = 12%).
 */

const count = z.number().int().nonnegative();

export const basketSide = z.enum(['long', 'short']);
export type BasketSideView = z.infer<typeof basketSide>;

export const coinBasketSummary = z.object({
  id: uuid,
  status: fundingTrialStatus,
  createdAt: isoDate,
  steppedAt: isoDate.nullable(),
  stoppedAt: isoDate.nullable(),
  capital: decimalString,
  /** The money now with the open positions at the venue's prices; the capital before the first step. */
  equity: decimalString,
  result: decimalString,
  /** When the first orders were sent; null until a Monday was ranked. */
  tradingSince: isoDate.nullable(),
  /** The Monday of the next ranking, past while it waits for its data; null once it was stopped. */
  nextReviewAt: isoDate.nullable(),
  /** Mondays left as they were, because too few coins qualified. */
  passed: count,
  /** What made the result with the prices: the funding received minus paid, over the whole trial... */
  funding: decimalString,
  /** ...the fees, and how much worse than the middle of the books the orders were filled. */
  fees: decimalString,
  crossing: decimalString,
  /** USD traded, and positions closed by their stop. */
  traded: decimalString,
  stops: count,
  /** Positions held now on each side. */
  long: count,
  short: count,
  /** How far the money is under the most it was: now, and at its worst. */
  fall: z.number(),
  deepest: z.number(),
});
export type CoinBasketSummary = z.infer<typeof coinBasketSummary>;

export const basketPosition = z.object({
  coin: z.string(),
  side: basketSide,
  size: decimalString,
  /** USD at the venue's price now. */
  value: decimalString,
  entry: decimalString,
  mark: decimalString,
  /** The price that closes it. */
  stop: decimalString,
  openedAt: isoDate,
  price: decimalString,
  funding: decimalString,
  fees: decimalString,
  net: decimalString,
});
export type BasketPositionView = z.infer<typeof basketPosition>;

export const basketCoin = z.object({
  coin: z.string(),
  /** Null in the middle of the ranking, where nothing is held. */
  side: basketSide.nullable(),
  /** What a long paid on Binance in the week before, as a fraction. */
  funding: decimalString,
  /** Standard deviation of the daily returns. */
  volatility: z.number(),
  /** USD traded on the median day. */
  volume: z.number(),
  /** Share of the money. */
  weight: z.number(),
});
export type BasketCoinView = z.infer<typeof basketCoin>;

export const coinBasketResponse = coinBasketSummary.extend({
  /** The longs first, then the biggest. */
  positions: z.array(basketPosition),
  /** The last ranking, from the lowest funding to the highest, and its Monday. */
  ranking: z.array(basketCoin),
  rankedOn: isoDate.nullable(),
  /** Hours of funding paid at the rate of the moment, because their own could not be read. */
  estimatedHours: count,
  /** The money over time: hour by hour at first, then one hour out of a few. */
  curve: z.array(z.object({ at: isoDate, equity: decimalString })),
  /** The newest first. */
  events: z.array(fundingTrialEvent),
});
export type CoinBasketResponse = z.infer<typeof coinBasketResponse>;

export const operatorCoinBasketsResponse = z.object({
  /** False where the API has no queue to the worker (development without Valkey). */
  available: z.boolean(),
  capital: z.object({ min: z.number(), max: z.number() }),
  /** The first ranking of one started now, already past on a Monday: it begins at once. */
  firstReviewAt: isoDate,
  /** The newest first. */
  baskets: z.array(coinBasketSummary),
});
export type OperatorCoinBasketsResponse = z.infer<typeof operatorCoinBasketsResponse>;

export const coinBasketParams = z.object({ id: uuid });

/** As written in the form: the basket's own rules say in words what is wrong with it. */
export const startCoinBasketBody = z.object({ capital: z.string().max(32) });
export type StartCoinBasketBody = z.infer<typeof startCoinBasketBody>;
