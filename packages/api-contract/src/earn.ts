import { z } from 'zod';
import { uuid } from './common.ts';
import { decimalString, historyRange } from './portfolio.ts';

/** A link the page can open: https only, never `javascript:` or plain http. */
const httpsUrl = z.url({ protocol: /^https$/ });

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

/**
 * How far a protocol's yields can be trusted (ADR 0020): curated blue chips, established ones
 * (large, old, audited, no recent serious hack), emerging ones (shown with warnings).
 */
export const protocolTier = z.enum(['blue-chip', 'established', 'emerging']);
export type ProtocolTier = z.infer<typeof protocolTier>;

/** A pool as the page shows it (ADR 0020): the ideas for the coins held and the Explore tab. */
export const explorePool = z.object({
  /** The data provider's id of the pool: one protocol can have several pools of the same token. */
  poolId: z.string(),
  mechanism: earnMechanism,
  tier: protocolTier,
  /** The workspace trusts this protocol: shown without its warnings. */
  trusted: z.boolean(),
  /** Why to be careful, in plain words ("Listed 4 months ago", "Hacked in Mar 2026 ($862K lost)"). */
  warnings: z.array(z.string()),
  /** Cautions on the rate itself (a jump above its average, a young pool): shown even when trusted. */
  rateNotes: z.array(z.string()),
  /** Network of the pool. */
  chainId: z.string(),
  chainName: z.string(),
  /** The token the pool takes and its symbol (`WETH` for ETH, `USDE` for a swap from USDC). */
  assetId: z.string(),
  tokenSymbol: z.string().nullable(),
  /** Every token the pool takes (`USDC`, `WETH` for a liquidity pool: both are deposited). */
  poolTokens: z.array(z.string()),
  /** That token's logo when we know one (the card's background); null otherwise. */
  logoUrl: z.string().nullable(),
  /** Protocol slug (`aave-v3`, `lido`, `steem-power`) and its name as shown. */
  protocol: z.string(),
  protocolName: z.string(),
  /** The pool as the protocol names it (`USDC`, `USDC-USDT`). */
  poolSymbol: z.string(),
  /** Yearly percentages today: the total, and its base and reward parts when known. */
  apy: decimalString,
  apyBase: decimalString.nullable(),
  apyReward: decimalString.nullable(),
  /** Average total rate of the last 30 days (block 3e-3); null when unknown. */
  apyMean30d: decimalString.nullable(),
  /** Tokens the rewards are paid in (`CRV`, `ARB`), when known. */
  rewardSymbols: z.array(z.string()),
  tvlUsd: decimalString,
  /** The pool's page on the data provider's site, and the protocol's own site (https only). */
  poolUrl: httpsUrl.nullable(),
  protocolUrl: httpsUrl.nullable(),
  /** Where to deposit in this pool on the protocol's own app (ADR 0036), when known. */
  depositUrl: httpsUrl.nullable(),
});
export type ExplorePool = z.infer<typeof explorePool>;

/** An idea for a coin held: a pool, how far it is, and what it would bring on what is held. */
export const yieldSuggestion = explorePool.extend({
  distance: suggestionDistance,
  /** The coin held (`ethereum`, `usd-coin`… as on the home page) and its symbol. */
  coinKey: z.string(),
  symbol: z.string().nullable(),
  /** What the suggestion is measured on: the coin held on the pool's network, or all of it from afar. */
  heldAmount: decimalString,
  heldUsd: decimalString,
  /** Networks the coin is held on (where a bridge would start). */
  heldChainNames: z.array(z.string()),
  /**
   * What the coins held would earn in a year, in USD, at the lower of today's rate and the 30-day
   * average: a short spike does not inflate it.
   */
  yearlyUsd: decimalString,
});
export type YieldSuggestion = z.infer<typeof yieldSuggestion>;

export const yieldSuggestionsResponse = z.object({ suggestions: z.array(yieldSuggestion) });
export type YieldSuggestionsResponse = z.infer<typeof yieldSuggestionsResponse>;

/**
 * The Explore tab (block 3e-4): the best pools for a kind of coin, held or not: every dollar
 * stablecoin, or a listed coin by its key (as on the home page).
 */
export const exploreKind = z.enum([
  'stablecoins',
  'ethereum',
  'bitcoin',
  'solana',
  'bnb',
  'avalanche',
  'polygon',
  'tron',
  'toncoin',
]);
export type ExploreKind = z.infer<typeof exploreKind>;
/** Risk accepted: blue chips only, also established protocols, or every tier (emerging with warnings). */
export const exploreRisk = z.enum(['blue-chip', 'established', 'all']);
export type ExploreRisk = z.infer<typeof exploreRisk>;

/** Smallest pool shown, in USD of deposits. */
export const exploreMinTvl = z.enum(['1m', '10m', '100m']);
export type ExploreMinTvl = z.infer<typeof exploreMinTvl>;

export const exploreQuery = z.object({
  kind: exploreKind.default('stablecoins'),
  /** Any token by its symbol (`CAKE`) instead of a kind; lookalikes priced apart are left out. */
  symbol: z
    .string()
    .trim()
    .min(1)
    .max(20)
    .regex(/^[A-Za-z0-9.+-]+$/)
    .optional(),
  chainId: z.string().min(3).max(80).optional(),
  mechanism: earnMechanism.optional(),
  risk: exploreRisk.default('all'),
  minTvl: exploreMinTvl.default('1m'),
  /** Highest steady rate first, or largest deposits first. */
  sort: z.enum(['apr', 'tvl']).default('apr'),
  /** Also farms whose two tokens can drift apart (impermanent loss): only here, never in the ideas. */
  priceRisk: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
  limit: z.coerce.number().int().min(1).max(60).default(30),
});
export type ExploreQuery = z.input<typeof exploreQuery>;
/** The query as the API reads it, defaults applied. */
export type ExploreOptions = z.output<typeof exploreQuery>;

/**
 * An incentive campaign (block 3h): rewards in tokens for a limited time on top of a pool's own rate,
 * paid by the protocol or its partners. Campaigns paying points belong to the airdrops.
 */
export const incentiveCampaign = z.object({
  id: z.string(),
  chainId: z.string(),
  chainName: z.string(),
  /** The campaign's title, as the provider writes it. */
  name: z.string(),
  action: z.enum(['lend', 'pool', 'hold', 'stake']),
  protocolName: z.string(),
  tier: protocolTier,
  trusted: z.boolean(),
  warnings: z.array(z.string()),
  /** The token of the kind asked for that the campaign takes, and its logo when known. */
  tokenSymbol: z.string(),
  logoUrl: z.string().nullable(),
  /** Yearly percent paid in the reward tokens; the pool's own rate apart, when known. */
  apr: decimalString,
  nativeApr: decimalString.nullable(),
  rewardSymbols: z.array(z.string()),
  tvlUsd: decimalString,
  /** When the campaign ends. */
  endsAt: z.iso.datetime({ offset: true }).nullable(),
  /** Where to deposit (https only). */
  url: httpsUrl.nullable(),
});
export type IncentiveCampaign = z.infer<typeof incentiveCampaign>;

export const exploreResponse = z.object({
  kind: exploreKind,
  /** Incentive campaigns for the same coins, highest reward rate first (block 3h). */
  campaigns: z.array(incentiveCampaign),
  /** Highest steady rate first (the lower of today's and the 30-day average). */
  pools: z.array(explorePool),
  /** Networks with pools of this kind, whatever the other filters: the network filter's choices. */
  networks: z.array(z.object({ chainId: z.string(), name: z.string() })),
});
export type ExploreResponse = z.infer<typeof exploreResponse>;

/** A workspace's choice on a protocol (ADR 0020): trust it (no warnings) or hide it from the ideas. */
export const protocolChoice = z.enum(['trusted', 'hidden']);
export type ProtocolChoice = z.infer<typeof protocolChoice>;

/** DefiLlama protocol slug (`aave-v3`, `ether.fi-stake`). */
export const protocolSlug = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .regex(/^[a-z0-9][a-z0-9.-]*$/);

export const protocolPreference = z.object({
  protocol: protocolSlug,
  /** The protocol's name as shown, or its slug when unknown. */
  name: z.string(),
  choice: protocolChoice,
});
export type ProtocolPreference = z.infer<typeof protocolPreference>;

export const protocolPreferencesResponse = z.object({ preferences: z.array(protocolPreference) });
export type ProtocolPreferencesResponse = z.infer<typeof protocolPreferencesResponse>;

export const protocolParams = z.object({ tenantId: uuid, protocol: protocolSlug });
export const setProtocolPreferenceBody = z.object({ choice: protocolChoice });
export type SetProtocolPreferenceBody = z.infer<typeof setProtocolPreferenceBody>;
