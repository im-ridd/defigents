import { z } from 'zod';
import { isoDate, uuid } from './common.ts';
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

/**
 * A value in dollars, euros and bitcoin, each at the rate of the moment of every movement that
 * made it (so a profit in euros is the one an investor in euros had); null without that rate.
 */
export const measures = z.object({
  usd: decimalString.nullable(),
  eur: decimalString.nullable(),
  btc: decimalString.nullable(),
});
export type MeasuresView = z.infer<typeof measures>;

const pnlFigures = z.object({
  /** What the coins held are worth now. */
  value: measures,
  /** What they cost (average cost; network fees included). */
  cost: measures,
  /** Value minus cost: the profit or loss on what is still held. */
  unrealized: measures,
  /** The profit or loss of what was sold or swapped away. */
  realized: measures,
});

/** Profit and loss of the coins (Fase 4b, ADR 0028), at the average cost. */
export const pnlResponse = z.object({
  total: pnlFigures,
  coins: z.array(
    pnlFigures.extend({
      key: z.string(),
      name: z.string(),
      symbol: z.string().nullable(),
      logoUrl: z.string().nullable(),
      amount: decimalString,
      /** What one coin cost on average, in each unit. */
      averagePrice: measures,
      /** Over 1% of the coins came in without a known price: counted at zero cost. */
      partial: z.boolean(),
      /**
       * Over 1% of the coins held are not explained by the history (an exchange, a network without it):
       * they cost the price of this day, the first the app saw them. `sinceShare`: their share of the
       * coin's value now, in percent.
       */
      since: isoDate.nullable(),
      sinceShare: decimalString.nullable(),
    }),
  ),
});
export type PnlResponse = z.infer<typeof pnlResponse>;
export type PnlCoin = PnlResponse['coins'][number];

/**
 * Network fees the wallets paid (Fase 4b): each at the dollar price of its day, like the income in
 * Earn. Only fees paid on chain: exchanges' trading fees are not read.
 */
export const feesResponse = z.object({
  totalUsd: decimalString,
  /** Transactions the wallets sent and paid a fee for (priced or not). */
  transactions: z.number().int().nonnegative(),
  /** Per transaction with a priced fee; null without one. */
  averageUsd: decimalString.nullable(),
  last30DaysUsd: decimalString,
  /** Fees of transactions that failed: paid for nothing. */
  failed: z.object({ valueUsd: decimalString, transactions: z.number().int().nonnegative() }),
  /** Transactions whose fee had no price on its day: left out of every value. */
  unpriced: z.number().int().nonnegative(),
  /** The first fee paid, null without any. */
  since: isoDate.nullable(),
  /** Largest first; `share` in percent of the total. */
  networks: z.array(
    z.object({
      chainId: z.string(),
      name: z.string(),
      valueUsd: decimalString,
      share: decimalString,
      transactions: z.number().int().nonnegative(),
    }),
  ),
  /** Every month from the first fee to this one (`YYYY-MM`), months without fees at zero. */
  months: z.array(z.object({ month: z.string().regex(/^\d{4}-\d{2}$/), valueUsd: decimalString })),
});
export type FeesResponse = z.infer<typeof feesResponse>;
