import { z } from 'zod';
import { uuid } from './common.ts';
import { decimalString } from './portfolio.ts';

/** Analytics of the coins (Fase 4b): the workspace, or one wallet. */
export const analyticsQuery = z.object({ walletId: uuid.optional() });
export type AnalyticsQuery = z.infer<typeof analyticsQuery>;

/** A part of the portfolio: its value and its share of the total, in percent (two decimals). */
const part = z.object({ valueUsd: decimalString, share: decimalString });

/** What kind of coin: dollar stablecoins, Bitcoin and its tokens, Ether and its tokens, every other coin. */
export const coinCategory = z.enum(['stablecoins', 'bitcoin', 'ethereum', 'other']);
export type CoinCategory = z.infer<typeof coinCategory>;

/** Where the coins are: wallets on chain, exchange accounts, coins entered by hand. */
export const holdingPlace = z.enum(['wallets', 'exchanges', 'manual']);
export type HoldingPlace = z.infer<typeof holdingPlace>;

export const compositionResponse = z.object({
  totalUsd: decimalString,
  /** The largest coins, then the rest together (`others`, null when there is none). */
  coins: z.array(
    part.extend({
      key: z.string(),
      name: z.string(),
      symbol: z.string().nullable(),
      logoUrl: z.string().nullable(),
    }),
  ),
  others: part.extend({ count: z.number().int().nonnegative() }).nullable(),
  categories: z.array(part.extend({ category: coinCategory })),
  places: z.array(part.extend({ place: holdingPlace })),
  /** In Earn positions (staking, delegations, lending, liquidity), as a share of the total. */
  earning: part,
  concentration: z.object({
    /** Share of the largest coin and of the five largest. */
    top1: decimalString,
    top5: decimalString,
    /** How many coins of equal weight would be as concentrated (1 ÷ Σ share²): one coin is 1. */
    effectiveCoins: decimalString,
  }),
});
export type CompositionResponse = z.infer<typeof compositionResponse>;
