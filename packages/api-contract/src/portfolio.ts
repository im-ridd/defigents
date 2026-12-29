import { z } from 'zod';
import { isoDate, label, uuid } from './common.ts';

/** Families of chains a wallet can belong to (CAIP-2 namespaces, ADR 0008). */
export const walletFamily = z.enum(['eip155', 'solana', 'steem', 'hive', 'bip122', 'tron', 'ton', 'cosmos', 'kaspa']);
export type WalletFamily = z.infer<typeof walletFamily>;

/** Exact decimal as a string (ADR 0003): amounts and USD values never travel as JSON numbers. */
export const decimalString = z.string().regex(/^-?\d+(?:\.\d+)?$/);

export const tenantParams = z.object({ tenantId: uuid });

/** The wallets of Agents (ADR 0039) and every other wallet, which make up the portfolio of the home. */
export const walletGroup = z.enum(['portfolio', 'agents']);
export type WalletGroup = z.infer<typeof walletGroup>;

/**
 * Which wallets a view covers (Agents 1b): one wallet with `walletId`; the wallets reading one
 * managed wallet of Agents with `managedWalletId` (its EVM and Solana addresses); otherwise a
 * group, the portfolio by default (every wallet but those of Agents) or `agents` (only those).
 */
export const walletScopeQuery = z.object({
  walletId: uuid.optional(),
  managedWalletId: uuid.optional(),
  group: walletGroup.optional(),
});
export const walletParams = z.object({ tenantId: uuid, walletId: uuid });

const tag = z.string().trim().min(1).max(32);
export const walletTags = z.array(tag).max(10);

export const detectWalletBody = z.object({ address: z.string().trim().min(1).max(200) });

export const walletCandidate = z.object({
  family: walletFamily,
  /** The address as it will be stored (normalised: EVM lowercase, TON raw form...). */
  address: z.string(),
  /** The name it was resolved from (ENS, SNS, TON DNS), null for a pasted address. */
  name: z.string().nullable(),
});

/**
 * Outcome of a name of a name service (ADR 0016): `resolved` (one candidate), `not-found`,
 * `unsupported` (a service the app cannot resolve, e.g. Unstoppable Domains) or `unavailable`
 * (it could not be checked right now).
 */
export const nameStatus = z.enum(['resolved', 'not-found', 'unsupported', 'unavailable']);
export type NameStatus = z.infer<typeof nameStatus>;

export const detectWalletResponse = z.object({
  candidates: z.array(walletCandidate),
  /** The name service of a pasted name (ENS, SNS…), null for addresses and account names. */
  nameService: z.string().nullable(),
  nameStatus: nameStatus.nullable(),
});
export type DetectWalletResponse = z.infer<typeof detectWalletResponse>;

export const addWalletBody = z.object({
  family: walletFamily,
  address: z.string().trim().min(1).max(200),
  label,
  tags: walletTags.default([]),
});
export type AddWalletBody = z.input<typeof addWalletBody>;

export const updateWalletBody = z
  .object({ label: label.optional(), tags: walletTags.optional() })
  .refine((body) => body.label !== undefined || body.tags !== undefined, { message: 'nothing to change' });
export type UpdateWalletBody = z.input<typeof updateWalletBody>;

/** A wallet's family as listed: a network family, or `manual` for the entries made by hand (ADR 0022). */
export const walletSummaryFamily = z.enum([...walletFamily.options, 'manual', 'cex']);
export type WalletSummaryFamily = z.infer<typeof walletSummaryFamily>;

export const walletSummary = z.object({
  id: uuid,
  family: walletSummaryFamily,
  address: z.string(),
  label: z.string(),
  tags: z.array(z.string()),
  createdAt: isoDate,
  /** Last automatic discovery of the active chains; null until the first one. */
  chainsCheckedAt: isoDate.nullable(),
  activeChains: z.array(z.string()),
  /** Last balance snapshot; null while the first one is pending. */
  lastSnapshotAt: isoDate.nullable(),
  /** Networks whose older transactions are still being read (activity, coins and chart still filling in). */
  historyPending: z.array(z.string()),
  /** The wallet of Agents whose balances it reads (ADR 0039): changed or removed there, not here. */
  managedWalletId: uuid.nullable(),
});
export type WalletSummary = z.infer<typeof walletSummary>;

export const walletListResponse = z.object({ wallets: z.array(walletSummary) });
export type WalletListResponse = z.infer<typeof walletListResponse>;

const queryFlag = z
  .enum(['true', 'false'])
  .default('false')
  .transform((value) => value === 'true');

export const portfolioQuery = walletScopeQuery.extend({
  /** Also list the hidden assets: spam and tokens without a price. */
  includeHidden: queryFlag,
});
export type PortfolioQuery = z.input<typeof portfolioQuery>;

export const assetHolding = z.object({
  assetId: z.string(),
  chainId: z.string(),
  symbol: z.string().nullable(),
  name: z.string().nullable(),
  logoUrl: z.string().nullable(),
  /** Flagged by a provider or by the spam heuristic (ADR 0012). */
  spam: z.boolean(),
  amount: decimalString,
  /**
   * Decimals of the asset's base units, to turn an amount back into them (a send of Agents); null
   * when the amount is shown in another unit (Steem Power in STEEM).
   */
  decimals: z.number().int().nonnegative().nullable(),
  priceUsd: decimalString.nullable(),
  /** null when the asset has no price yet. */
  valueUsd: decimalString.nullable(),
  /** What the price did to the value in the last 24 hours; null without a price from then. */
  change24hUsd: decimalString.nullable(),
  /** Value per wallet holding the asset. */
  wallets: z.array(z.object({ walletId: uuid, amount: decimalString, valueUsd: decimalString.nullable() })),
});
export type AssetHolding = z.infer<typeof assetHolding>;

/**
 * One coin, whatever network or wrapper holds it (BTC, WBTC, cbBTC → Bitcoin; STEEM and Steem
 * Power → Steem): the home list. Its assets stay in `assets` for the detail page.
 */
export const coinHolding = z.object({
  /** `bitcoin`, `ethereum`… for listed coins, `token:<SYMBOL>|<name>` or the asset id otherwise. */
  key: z.string(),
  name: z.string(),
  symbol: z.string().nullable(),
  logoUrl: z.string().nullable(),
  spam: z.boolean(),
  /** In the coin's unit (wrapped tokens count 1:1). */
  amount: decimalString,
  priceUsd: decimalString.nullable(),
  valueUsd: decimalString.nullable(),
  /** Change of the value from price moves in the last 24 hours, in USD and in percent. */
  change24hUsd: decimalString.nullable(),
  change24hPct: decimalString.nullable(),
  assetIds: z.array(z.string()),
  chainIds: z.array(z.string()),
});
export type CoinHolding = z.infer<typeof coinHolding>;

/** Dollars per euro and per bitcoin, to show values in those too; null without a price. */
export const exchangeRates = z.object({ eur: decimalString.nullable(), btc: decimalString.nullable() });
export type ExchangeRates = z.infer<typeof exchangeRates>;

export const portfolioResponse = z.object({
  totalUsd: decimalString,
  /** The rates now. */
  rates: exchangeRates,
  /** The rates about a day ago: the 24h change of each coin in euros or bitcoin. */
  ratesDayAgo: exchangeRates,
  /**
   * Oldest reading of the networks with funds, so the total is at least this fresh (without funds, the
   * latest reading of any network). Holdings entered by hand are never read; null before the first reading.
   */
  asOf: isoDate.nullable(),
  /** Networks with funds not read for over three hours, the oldest first: their last amounts still count. */
  late: z.array(z.object({ chainId: z.string(), name: z.string(), since: isoDate })),
  byChain: z.array(z.object({ chainId: z.string(), name: z.string(), valueUsd: decimalString })),
  byWallet: z.array(z.object({ walletId: uuid, label: z.string(), valueUsd: decimalString })),
  assets: z.array(assetHolding),
  coins: z.array(coinHolding),
  /** Native coins held but not priced yet: listed, not counted in the total. */
  unpriced: z.number().int().nonnegative(),
  /**
   * The venue accounts of the managed wallets in view (Agents 3-10f), at their latest hourly reading:
   * margin, open profit and spot quote. Not in `totalUsd`, which counts the wallets' own holdings.
   */
  venues: z.array(z.object({ managedWalletId: uuid, venue: z.string(), valueUsd: decimalString, at: isoDate })),
  /** Assets left out of the list by default (listed with `includeHidden`), never counted in the total. */
  hidden: z.object({
    spam: z.number().int().nonnegative(),
    /** Tokens no price provider knows: almost always worthless airdrops. */
    unpriced: z.number().int().nonnegative(),
  }),
});
export type PortfolioResponse = z.infer<typeof portfolioResponse>;

/** `all`: from the first transaction of the wallets in view (block 4d). */
export const historyRange = z.enum(['1d', '7d', '30d', '90d', '1y', 'all']);
export type HistoryRange = z.infer<typeof historyRange>;

export const historyQuery = walletScopeQuery.extend({ range: historyRange.default('30d') });
export type HistoryQuery = z.input<typeof historyQuery>;

export const historyResponse = z.object({
  range: historyRange,
  /**
   * Each point with the rates of its moment (carried forward; null before the first one known). For
   * a managed wallet or the wallets of Agents, `totalUsd` includes their venue accounts (Agents 3-10f).
   */
  points: z.array(z.object({ ts: isoDate, totalUsd: decimalString, rates: exchangeRates })),
  /** Values before the wallets were added are rebuilt from their transaction history (block 4d). */
  rebuilt: z.object({
    /** Points before this moment include rebuilt balances; null when none do. */
    before: isoDate.nullable(),
    /** Networks (names) whose history does not explain their whole balance: rebuilt values are approximate. */
    approximate: z.array(z.string()),
    /** Networks (names) whose history is still loading: their value starts when they were added. */
    loading: z.array(z.string()),
    /**
     * Why each approximate network is approximate: `unexplained` = the balance at the first snapshot
     * differs from what the transactions add up to (per asset: positive = more than they explain);
     * `incomplete` = some transactions could not be read entirely; `no-history` = no history is read.
     */
    reasons: z.array(
      z.object({
        chainName: z.string(),
        reason: z.enum(['unexplained', 'incomplete', 'no-history']),
        assets: z.array(z.object({ symbol: z.string().nullable(), amount: decimalString, valueUsd: decimalString })),
      }),
    ),
  }),
});
export type HistoryResponse = z.infer<typeof historyResponse>;

/** Price of one asset over time (coin detail page). */
export const priceHistoryQuery = z.object({
  assetId: z.string().min(3).max(300),
  range: historyRange.default('30d'),
});
export type PriceHistoryQuery = z.infer<typeof priceHistoryQuery>;

export const priceHistoryResponse = z.object({
  range: historyRange,
  assetId: z.string(),
  /**
   * Where the candles come from (ADR 0021): `binance-candles`, `defillama-candles`; null when the
   * chart is built from our own price readings.
   */
  source: z.string().nullable(),
  /**
   * One point per bucket: `usd` is the last price (the close); open, high and low make the candle.
   * The open is the previous close, so candles join; buckets without a price repeat the last one.
   * `rates`: dollars per euro and per bitcoin at that moment, to show the price in those too.
   */
  points: z.array(
    z.object({
      ts: isoDate,
      usd: decimalString,
      open: decimalString,
      high: decimalString,
      low: decimalString,
      rates: exchangeRates,
    }),
  ),
});
export type PriceHistoryResponse = z.infer<typeof priceHistoryResponse>;

/** The operator's refresh button: fresh balances, prices and transactions of the workspace, or of one wallet. */
export const refreshBody = z.object({ walletId: uuid.optional() });
export type RefreshBody = z.infer<typeof refreshBody>;
export const refreshResponse = z.object({
  /** False when a refresh was asked moments ago: the data is already on its way. */
  queued: z.boolean(),
  /** When the button can ask again. */
  retryAfterSeconds: z.number().int().nonnegative(),
});
export type RefreshResponse = z.infer<typeof refreshResponse>;
