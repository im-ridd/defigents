import { z } from 'zod';
import { isoDate } from './common.ts';
import { decimalString } from './portfolio.ts';

/**
 * The comparison of the ways to do a swap with a deposit address (ADR 0056), for the platform's own
 * account: what the user would pay next to what would stay with us. Quotes only, no swap is ever made.
 */

const swapSide = z.object({ symbol: z.string(), network: z.string() });

export const swapWay = z.object({
  /** The service or the route; `direct` is the best of our own routes, before each had its quotes. */
  provider: z.string(),
  /** `our-wallet` and `direct` have the deposit reach an address of ours. */
  kind: z.enum(['service', 'service-no-fee', 'our-wallet', 'direct']),
  /** Percent of what is sent, our fee included, against the market: the median round, and the last one. */
  typicalCost: decimalString,
  latestCost: decimalString.nullable(),
  /** Percent of what is sent that stays with us. */
  kept: decimalString,
});
export type SwapWayView = z.infer<typeof swapWay>;

export const comparedSwap = z.object({
  sell: swapSide,
  buy: swapSide,
  /** Dollars sent. */
  usd: z.number().int().positive(),
  /** The cheapest for the user first. */
  ways: z.array(swapWay),
  /** The services that never had a quote for it. */
  missing: z.array(z.string()),
});
export type ComparedSwap = z.infer<typeof comparedSwap>;

export const operatorSwapComparisonResponse = z.object({
  /** The first and the last hour with quotes; null before any. */
  first: isoDate.nullable(),
  last: isoDate.nullable(),
  /** The end of the week of hourly rounds; after it they go on, a few times a day. */
  endsAt: isoDate.nullable(),
  swaps: z.array(comparedSwap),
});
export type OperatorSwapComparisonResponse = z.infer<typeof operatorSwapComparisonResponse>;
