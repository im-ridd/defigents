import { z } from 'zod';
import { isoDate, uuid } from './common.ts';
import { decimalString, walletScopeQuery } from './portfolio.ts';

/** Transaction history of the workspace or of one wallet (Fase 4, ADR 0017), newest first. */
export const activityQuery = walletScopeQuery.extend({
  chainId: z.string().min(3).max(80).optional(),
  /** Only transactions moving one of these assets (comma-separated CAIP-19 ids: a coin's tokens). */
  assetIds: z
    .string()
    .max(4000)
    .optional()
    .transform((value) => value?.split(',').filter((id) => id !== ''))
    .refine((ids) => ids === undefined || ids.length <= 50, 'At most 50 assets'),
  /** Opaque cursor from the previous page. */
  before: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  /** Transactions from others that brought only spam (fake or unpriced tokens) in: left out or listed. */
  spam: z.enum(['hide', 'show']).default('hide'),
  /** Also list transactions from others worth less than 5 cents (dust, micro-payouts). */
  includeDust: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
});
export type ActivityQuery = z.input<typeof activityQuery>;
export type SpamMode = z.output<typeof activityQuery>['spam'];

export const activityMovement = z.object({
  assetId: z.string(),
  symbol: z.string().nullable(),
  name: z.string().nullable(),
  logoUrl: z.string().nullable(),
  /**
   * Signed exact decimal (`-12.5` left the wallet), in `symbol`; null when the asset's decimals are
   * unknown. Steem/Hive Power is shown in SP/HP at today's ratio, rounded to 3 decimals.
   */
  amount: z.string().nullable(),
  /** Signed base units of the asset itself (VESTS for Power), always exact. */
  raw: z.string(),
  spam: z.boolean(),
});
export type ActivityMovement = z.infer<typeof activityMovement>;

/**
 * What the transaction did. `reward`, `stake`, `trade` and `other` come from chains that describe
 * their own operations (Steem/Hive: rewards, power up/down, internal market, account fees).
 */
export const activityKind = z.enum([
  'send',
  'receive',
  'swap',
  'contract',
  'failed',
  'reward',
  'stake',
  'trade',
  'other',
]);
export type ActivityKind = z.infer<typeof activityKind>;

/** The reward a day's total adds up (Steem/Hive): content, witness, savings interest, delegation payouts. */
export const activityReward = z.enum(['author', 'curation', 'benefactor', 'producer', 'interest', 'delegation']);
export type ActivityReward = z.infer<typeof activityReward>;

export const activityItem = z.object({
  walletId: uuid,
  walletLabel: z.string(),
  chainId: z.string(),
  chainName: z.string(),
  hash: z.string(),
  /** Block (slot on Solana) of the transaction, or of the latest operation of a daily total. */
  block: z.string(),
  ts: isoDate,
  kind: activityKind,
  /** For `reward`: which reward this day's total is; null otherwise. */
  reward: activityReward.nullable(),
  /** Fee paid by the wallet, exact decimal of the native coin; null when someone else paid it. */
  fee: z.object({ amount: z.string(), symbol: z.string().nullable() }).nullable(),
  counterparty: z.string().nullable(),
  /** False when native movements may be missing. */
  complete: z.boolean(),
  movements: z.array(activityMovement),
  /**
   * A swap (or a market trade) measured today: what was received is worth `receivedUsd` now, what
   * was given would be worth `keptUsd` had it been kept; `resultUsd` is the difference. `thenUsd`:
   * what was given was worth at the time. Null for other kinds, or when a coin has no price.
   */
  swap: z
    .object({
      thenUsd: decimalString.nullable(),
      keptUsd: decimalString,
      receivedUsd: decimalString,
      resultUsd: decimalString,
    })
    .nullable(),
});
export type ActivityItem = z.infer<typeof activityItem>;

export const activityResponse = z.object({
  items: z.array(activityItem),
  /** Cursor of the next (older) page; null at the end. */
  next: z.string().nullable(),
  /** Older history is still being read for some wallet or network in view. */
  syncing: z.boolean(),
  /** Which: each wallet whose history is still being read, with its networks. */
  syncingWallets: z.array(z.object({ walletId: z.uuid(), label: z.string(), chains: z.array(z.string()) })),
});
export type ActivityResponse = z.infer<typeof activityResponse>;

/** Networks with at least one listed transaction, for the Activity filter. */
export const activityNetworksQuery = walletScopeQuery;
export type ActivityNetworksQuery = z.input<typeof activityNetworksQuery>;

export const activityNetworksResponse = z.object({
  networks: z.array(z.object({ chainId: z.string(), name: z.string() })),
});
export type ActivityNetworksResponse = z.infer<typeof activityNetworksResponse>;

/** Coins the wallets ever moved, for the Activity filter: grouped as on the home page, without spam. */
export const activityCoinsQuery = walletScopeQuery;
export type ActivityCoinsQuery = z.input<typeof activityCoinsQuery>;

export const activityCoin = z.object({
  /** The coin's key on the home page. */
  key: z.string(),
  name: z.string(),
  symbol: z.string().nullable(),
  logoUrl: z.string().nullable(),
  /** Its tokens on every network, for `activityQuery.assetIds`. */
  assetIds: z.array(z.string()),
});
export type ActivityCoin = z.infer<typeof activityCoin>;

export const activityCoinsResponse = z.object({ coins: z.array(activityCoin) });
export type ActivityCoinsResponse = z.infer<typeof activityCoinsResponse>;
