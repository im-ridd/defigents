import { z } from 'zod';
import { uuid } from './common.ts';
import { decimalString, historyRange } from './portfolio.ts';

/** Income in a period (Fase 3, blocks 3b and 3d): staking and delegation rewards, interest. */
export const earnQuery = z.object({
  range: historyRange.default('30d'),
  /** Only this wallet; every wallet of the workspace when absent. */
  walletId: uuid.optional(),
});
export type EarnQuery = z.input<typeof earnQuery>;

/**
 * What produces the income (Earn tabs): locking a coin to secure a network, lending power to an
 * account that pays for it, lending or saving, providing liquidity.
 */
export const earnMechanism = z.enum(['staking', 'delegation', 'lending', 'liquidity']);
export type EarnMechanism = z.infer<typeof earnMechanism>;

/** One kind of reward of one network over the period. */
export const earnSource = z.object({
  mechanism: earnMechanism,
  chainId: z.string(),
  chainName: z.string(),
  /** `delegation` (payouts of a delegation service), `producer`, `interest`. */
  type: z.string(),
  /** The paying account, for `delegation`. */
  counterparty: z.string().nullable(),
  /** What was earned, per asset (Steem/Hive Power shown in SP/HP). */
  amounts: z.array(z.object({ assetId: z.string(), symbol: z.string().nullable(), amount: decimalString })),
  /** Value when earned (each day at that day's price); null when no price is known. */
  valueUsd: decimalString.nullable(),
});
export type EarnSource = z.infer<typeof earnSource>;

export const earnResponse = z.object({
  range: historyRange,
  /** Start of the period (the first reward for `all`). */
  from: z.iso.datetime({ offset: true }),
  totalUsd: decimalString,
  /** Value earned per day (UTC), days without rewards left out. */
  days: z.array(z.object({ day: z.iso.date(), valueUsd: decimalString })),
  sources: z.array(earnSource),
  /** Value earned per mechanism, every mechanism listed (0 when nothing came in). */
  byMechanism: z.array(z.object({ mechanism: earnMechanism, valueUsd: decimalString })),
});
export type EarnResponse = z.infer<typeof earnResponse>;

/** Where the coins held could earn (Fase 3, block 3d): information, not advice. */
export const yieldSuggestionsQuery = z.object({ walletId: uuid.optional() });
export type YieldSuggestionsQuery = z.input<typeof yieldSuggestionsQuery>;

/**
 * How far a suggestion is from the coins held (ADR 0020): the same coin on a network where it is
 * held, the same coin on another network (a bridge first), or another dollar stablecoin (a swap first).
 */
export const suggestionDistance = z.enum(['same-network', 'other-network', 'similar-coin']);
export type SuggestionDistance = z.infer<typeof suggestionDistance>;

export const yieldSuggestion = z.object({
  mechanism: earnMechanism,
  distance: suggestionDistance,
  /** Network of the pool. */
  chainId: z.string(),
  chainName: z.string(),
  /** The coin held (`ethereum`, `usd-coin`… as on the home page) and its symbol. */
  coinKey: z.string(),
  symbol: z.string().nullable(),
  /** What the suggestion is measured on: the coin held on the pool's network, or all of it from afar. */
  heldAmount: decimalString,
  heldUsd: decimalString,
  /** Networks the coin is held on (where a bridge would start). */
  heldChainNames: z.array(z.string()),
  /** The token the pool takes and its symbol (`WETH` for ETH, `USDE` for a swap from USDC). */
  assetId: z.string(),
  tokenSymbol: z.string().nullable(),
  /** Protocol slug (`aave-v3`, `lido`, `steem-power`) and its name as shown. */
  protocol: z.string(),
  protocolName: z.string(),
  /** The pool as the protocol names it (`USDC`, `USDC-USDT`). */
  poolSymbol: z.string(),
  /** Yearly percentages: the total, and its base and reward parts when known. */
  apy: decimalString,
  apyBase: decimalString.nullable(),
  apyReward: decimalString.nullable(),
  tvlUsd: decimalString,
  /** What the coins held would earn in a year at this rate, in USD. */
  yearlyUsd: decimalString,
});
export type YieldSuggestion = z.infer<typeof yieldSuggestion>;

export const yieldSuggestionsResponse = z.object({ suggestions: z.array(yieldSuggestion) });
export type YieldSuggestionsResponse = z.infer<typeof yieldSuggestionsResponse>;
