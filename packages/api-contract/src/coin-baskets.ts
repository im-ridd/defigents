import { z } from 'zod';
import { isoDate, uuid } from './common.ts';
import { decimalString } from './portfolio.ts';
import { heldCoinsPage, heldCoinsSummary, heldSide } from './held-coins.ts';

/**
 * The simulated baskets of coins on the operator page (Agents 7, ADR 0048): every Monday long the coins
 * with the lowest funding and short the ones with the highest, with no real money. Amounts are exact
 * decimals in USDC, shares plain numbers (0.12 = 12%).
 */

export const coinBasketSummary = heldCoinsSummary.extend({
  /** The Monday of the next ranking, past while it waits for its data; null once it was stopped. */
  nextReviewAt: isoDate.nullable(),
  /** Mondays left as they were, because too few coins qualified. */
  passed: z.number().int().nonnegative(),
});
export type CoinBasketSummary = z.infer<typeof coinBasketSummary>;

export const basketCoin = z.object({
  coin: z.string(),
  /** Null in the middle of the ranking, where nothing is held. */
  side: heldSide.nullable(),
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
  ...heldCoinsPage.shape,
  /** The last ranking, from the lowest funding to the highest, and its Monday. */
  ranking: z.array(basketCoin),
  rankedOn: isoDate.nullable(),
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
