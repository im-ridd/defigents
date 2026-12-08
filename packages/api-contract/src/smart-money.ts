import { z } from 'zod';
import { isoDate, uuid } from './common.ts';
import { decimalString, tenantParams } from './portfolio.ts';

/**
 * Smart money (ADR 0032): traders to discover, wallets a workspace follows, their moves. Followed
 * wallets are someone else's: they never count in the workspace's net worth.
 */

/** A 0x address, in lower case. */
export const traderAddressParam = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^0x[0-9a-f]{40}$/, 'Enter a 0x address of 40 hex characters');

export const traderParams = tenantParams.extend({ address: traderAddressParam });
export const followedParams = tenantParams.extend({ followedId: uuid });

/** At most this many followed wallets per workspace (the providers' free limits). */
export const FOLLOWED_LIMIT = 30;

export const traderStyle = z.enum(['holder', 'swing', 'day-trader', 'scalper', 'market-maker', 'bot', 'inactive']);
export type TraderStyle = z.infer<typeof traderStyle>;

export const traderDirection = z.enum(['long', 'short', 'neutral', 'flat']);
export type TraderDirection = z.infer<typeof traderDirection>;

/**
 * Discover lenses: `steady` (more profitable fortnights, small drawdowns), `month` (best PnL of the
 * month: the trend of the moment), `vaults` (the venue's vaults anyone can deposit in, largest
 * first), `nansen` (traders Nansen labels smart money).
 */
export const discoverLens = z.enum(['steady', 'month', 'vaults', 'nansen']);
export type DiscoverLens = z.infer<typeof discoverLens>;

/** Account value: under $100k, up to $1M, more. */
export const accountSize = z.enum(['any', 'small', 'medium', 'large']);
export type AccountSize = z.infer<typeof accountSize>;

export const smartMoneyScope = z.enum(['hyperliquid', 'evm']);
export type SmartMoneyScope = z.infer<typeof smartMoneyScope>;

const queryFlag = z
  .enum(['true', 'false'])
  .default('false')
  .transform((value) => value === 'true');

export const discoverQuery = z.object({
  lens: discoverLens.default('steady'),
  /** Nansen's list: Hyperliquid traders or EVM wallets. */
  scope: smartMoneyScope.default('hyperliquid'),
  style: traderStyle.optional(),
  direction: traderDirection.optional(),
  size: accountSize.default('any'),
  /** Bots, market makers, scalpers and inactive accounts are hidden unless asked for. */
  showAll: queryFlag,
});
export type DiscoverQuery = z.input<typeof discoverQuery>;

/** What the analysis of a candidate found (curve, positions, a week of trades). */
export const traderAnalysis = z.object({
  /** Profitable fortnights among the last ones read (up to six). */
  positiveFortnights: z.number().int(),
  fortnights: z.number().int(),
  return30d: decimalString.nullable(),
  return90d: decimalString.nullable(),
  /** Largest fall of the account from a peak, as a fraction. */
  maxDrawdown: decimalString.nullable(),
  direction: traderDirection,
  /** Open positions' value over the account value. */
  leverage: decimalString.nullable(),
  openPositions: z.number().int(),
  style: traderStyle,
  fillsPerDay: decimalString,
  medianHoldHours: decimalString.nullable(),
  analyzedAt: isoDate,
});
export type TraderAnalysis = z.infer<typeof traderAnalysis>;

/** The venue's leaderboard numbers. */
export const leaderboardStats = z.object({
  accountValue: decimalString,
  pnlWeek: decimalString,
  pnlMonth: decimalString,
  roiMonth: decimalString,
  volumeMonth: decimalString,
  pnlAllTime: decimalString,
  roiAllTime: decimalString,
});
export type LeaderboardStats = z.infer<typeof leaderboardStats>;

/** A provider's smart money label (Nansen), with its own numbers over 30 days. */
export const smartMoneyLabel = z.object({
  source: z.string(),
  scope: smartMoneyScope,
  label: z.string().nullable(),
  pnlUsd: decimalString,
  roi: decimalString.nullable(),
  trades: z.number().int().nullable(),
});
export type SmartMoneyLabel = z.infer<typeof smartMoneyLabel>;

/** A vault of the venue: an account its leader trades with the depositors' money. */
export const traderVault = z.object({
  name: z.string(),
  leader: z.string(),
  /** Deposits, USD. */
  tvl: decimalString,
  /** The venue's annual return, as a fraction. */
  apr: decimalString.nullable(),
});
export type TraderVault = z.infer<typeof traderVault>;

export const discoverTrader = z.object({
  address: z.string(),
  /** The venue's public name, if the trader set one. */
  displayName: z.string().nullable(),
  leaderboard: leaderboardStats.nullable(),
  analysis: traderAnalysis.nullable(),
  smartMoney: smartMoneyLabel.nullable(),
  vault: traderVault.nullable(),
  /** The workspace's followed wallet with this address, if any. */
  followedId: uuid.nullable(),
});
export type DiscoverTrader = z.infer<typeof discoverTrader>;

export const discoverResponse = z.object({
  lens: discoverLens,
  traders: z.array(discoverTrader),
  /** When the leaderboard was last read; null before the first time. */
  listedAt: isoDate.nullable(),
  candidates: z.number().int(),
  analyzed: z.number().int(),
  /** Whether a Nansen list exists (the worker has its key). */
  smartMoneyLists: z.boolean(),
});
export type DiscoverResponse = z.infer<typeof discoverResponse>;

export const followBody = z.object({
  address: traderAddressParam,
  label: z.string().trim().min(1).max(100),
  note: z.string().trim().max(1000).optional(),
});
export type FollowBody = z.infer<typeof followBody>;

export const updateFollowedBody = z
  .object({
    label: z.string().trim().min(1).max(100).optional(),
    /** Empty clears it. */
    note: z.string().trim().max(1000).optional(),
  })
  .refine((body) => body.label !== undefined || body.note !== undefined, 'Nothing to change');
export type UpdateFollowedBody = z.infer<typeof updateFollowedBody>;

/** A Hyperliquid position, open now. */
export const perpPositionView = z.object({
  /** The coin (`BTC`, `xyz.TSLA`). */
  coin: z.string(),
  side: z.enum(['long', 'short']),
  size: decimalString,
  entryPrice: decimalString.nullable(),
  valueUsd: decimalString,
  unrealizedPnl: decimalString,
  leverage: decimalString.nullable(),
  liquidationPrice: decimalString.nullable(),
});
export type PerpPositionView = z.infer<typeof perpPositionView>;

export const followedWalletView = z.object({
  id: uuid,
  address: z.string(),
  label: z.string(),
  note: z.string().nullable(),
  createdAt: isoDate,
  /** The Hyperliquid account; null before the first reading. */
  perp: z
    .object({
      accountValue: decimalString,
      pnlWeek: decimalString.nullable(),
      pnlMonth: decimalString.nullable(),
      /** Open positions, largest first. */
      positions: z.array(perpPositionView),
      updatedAt: isoDate,
    })
    .nullable(),
  evm: z.object({
    /** Chains where it is active; null until they are checked. */
    chains: z.array(z.object({ id: z.string(), name: z.string() })).nullable(),
    /** Value of its tokens (priced, without spam and dust); null before the first reading. */
    valueUsd: decimalString.nullable(),
    updatedAt: isoDate.nullable(),
  }),
  /** The last reading that failed, if the next one did not succeed yet. */
  error: z.string().nullable(),
});
export type FollowedWalletView = z.infer<typeof followedWalletView>;

export const followedListResponse = z.object({
  wallets: z.array(followedWalletView),
  limit: z.number().int(),
});
export type FollowedListResponse = z.infer<typeof followedListResponse>;

export const moveKind = z.enum(['open', 'increase', 'reduce', 'close', 'flip', 'swap', 'send', 'receive']);
export type MoveKind = z.infer<typeof moveKind>;

export const moveSource = z.enum(['all', 'hyperliquid', 'evm']);
export type MoveSource = z.infer<typeof moveSource>;

export const movesQuery = z.object({
  /** One followed wallet only. */
  followedId: uuid.optional(),
  source: moveSource.default('all'),
  kind: moveKind.optional(),
  /** Only moves worth at least this many dollars. */
  minValue: decimalString.optional(),
  /** Older than this (the `nextBefore` of the previous page). */
  before: isoDate.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
export type MovesQuery = z.input<typeof movesQuery>;

export const traderMove = z.object({
  ts: isoDate,
  followedId: uuid,
  /** The followed wallet's address and label. */
  address: z.string(),
  label: z.string(),
  /** `venue:hyperliquid` or an EVM chain (CAIP-2). */
  source: z.string(),
  sourceName: z.string(),
  kind: moveKind,
  asset: z.string(),
  symbol: z.string().nullable(),
  logoUrl: z.string().nullable(),
  /** Perps: the side opened, grown or closed. */
  side: z.enum(['long', 'short']).nullable(),
  /** Perps: coins, positive. EVM: tokens, negative when they left the wallet. */
  quantity: decimalString,
  price: decimalString.nullable(),
  valueUsd: decimalString.nullable(),
  realizedPnl: decimalString.nullable(),
  hash: z.string().nullable(),
  /** The dollar value uses a later price than the moment of the move. */
  approximate: z.boolean(),
});
export type TraderMove = z.infer<typeof traderMove>;

export const movesResponse = z.object({
  moves: z.array(traderMove),
  /** Pass as `before` for the next page; null at the end. */
  nextBefore: isoDate.nullable(),
});
export type MovesResponse = z.infer<typeof movesResponse>;

export const storiesQuery = z.object({
  /** One followed wallet only. */
  followedId: uuid.optional(),
  source: moveSource.default('all'),
  /** Only the stories that weigh on the trader (ADR 0033); `false` shows every one. */
  notable: queryFlag.default(true),
  /** Stories that ended before this (the `nextBefore` of the previous page). */
  before: isoDate.optional(),
});
export type StoriesQuery = z.input<typeof storiesQuery>;

export const storyKind = z.enum([
  'opened',
  'added',
  'reduced',
  'closed',
  'flipped',
  'round-trip',
  'swapped',
  'sent',
  'received',
]);
export type StoryKind = z.infer<typeof storyKind>;

export const storyAsset = z.object({
  asset: z.string(),
  symbol: z.string().nullable(),
  logoUrl: z.string().nullable(),
});

export const storyLegView = storyAsset.extend({
  /** Signed: positive entered the wallet. */
  quantity: decimalString,
  valueUsd: decimalString.nullable(),
});

/** A position still open: how the trade went since the story. */
export const storyNowView = z.object({
  markPrice: decimalString,
  /** Price move since the story's average price, signed for the trader (positive = in their favour). */
  move: decimalString,
  unrealizedPnl: decimalString,
});

export const storyView = z.object({
  /** Stable within a page: trader, source, asset and time. */
  id: z.string(),
  followedId: uuid,
  address: z.string(),
  label: z.string(),
  kind: storyKind,
  source: z.string(),
  sourceName: z.string(),
  start: isoDate,
  end: isoDate,
  /** Perps: the market and the side held (or closed); null for EVM. */
  perp: storyAsset
    .extend({
      side: z.enum(['long', 'short']),
      orders: z.number().int(),
      positionBefore: decimalString,
      positionAfter: decimalString,
      averagePrice: decimalString.nullable(),
      /** Net of fees: only the fees (negative) when nothing was closed. */
      realizedPnl: decimalString,
      /** Fees paid, positive. */
      fees: decimalString,
      /** Added or reduced: change of the position as a fraction. */
      change: decimalString.nullable(),
      leverage: decimalString.nullable(),
      now: storyNowView.nullable(),
    })
    .nullable(),
  /** EVM: what entered and left the wallet. */
  legs: z.array(storyLegView),
  valueUsd: decimalString.nullable(),
  /** Share of the trader's money, as a fraction; null when the account is unknown. */
  accountShare: decimalString.nullable(),
  notable: z.boolean(),
  hash: z.string().nullable(),
});
export type StoryView = z.infer<typeof storyView>;

export const assetFlowView = storyAsset.extend({
  /** Signed USD: positive = more long (or less short). */
  netUsd: decimalString,
  buyers: z.number().int(),
  sellers: z.number().int(),
});

export const storySummaryView = z.object({
  since: isoDate,
  traders: z.number().int(),
  opened: z.number().int(),
  closed: z.number().int(),
  flows: z.array(assetFlowView),
});
export type StorySummaryView = z.infer<typeof storySummaryView>;

export const storiesResponse = z.object({
  stories: z.array(storyView),
  /** The last 24 hours; only on the first page. */
  summary: storySummaryView.nullable(),
  /** Pass as `before` for the next page; null at the end. */
  nextBefore: isoDate.nullable(),
  /** The page covers stories that ended between `nextBefore` and `before`. */
  from: isoDate,
});
export type StoriesResponse = z.infer<typeof storiesResponse>;

/** `[ms, accountValue, pnl]`. */
export const curvePointView = z.tuple([z.number().int(), decimalString, decimalString]);
export const curveWindow = z.enum(['day', 'week', 'month', 'allTime']);
export type CurveWindow = z.infer<typeof curveWindow>;

export const tokenBalanceView = z.object({
  chainId: z.string(),
  chainName: z.string(),
  asset: z.string(),
  symbol: z.string().nullable(),
  logoUrl: z.string().nullable(),
  quantity: decimalString,
  priceUsd: decimalString.nullable(),
  valueUsd: decimalString.nullable(),
});
export type TokenBalanceView = z.infer<typeof tokenBalanceView>;

/**
 * A trader's page: followed or not. The Hyperliquid account of a followed wallet is the stored one;
 * of anyone else it is read now (`live`), and missing when it could not be read.
 */
export const traderResponse = z.object({
  address: z.string(),
  followed: z.object({ id: uuid, label: z.string(), note: z.string().nullable(), createdAt: isoDate }).nullable(),
  displayName: z.string().nullable(),
  leaderboard: leaderboardStats.nullable(),
  analysis: traderAnalysis.nullable(),
  smartMoney: z.array(smartMoneyLabel),
  vault: traderVault.nullable(),
  perp: z
    .object({
      accountValue: decimalString,
      positions: z.array(perpPositionView),
      curves: z.record(curveWindow, z.array(curvePointView)),
      updatedAt: isoDate,
      live: z.boolean(),
    })
    .nullable(),
  evm: z
    .object({
      chains: z.array(z.object({ id: z.string(), name: z.string() })).nullable(),
      balances: z.array(tokenBalanceView),
      valueUsd: decimalString,
      updatedAt: isoDate.nullable(),
    })
    .nullable(),
  error: z.string().nullable(),
});
export type TraderResponse = z.infer<typeof traderResponse>;

/** How a group of traders is positioned on one coin (ADR 0033, SM-2b). */
export const positioningSideView = z.object({
  longs: z.number().int(),
  shorts: z.number().int(),
  longUsd: decimalString,
  shortUsd: decimalString,
  /** Long minus short: positive when the group leans long. */
  netUsd: decimalString,
});
export type PositioningSideView = z.infer<typeof positioningSideView>;

export const coinPositioningView = storyAsset.extend({
  /** The best analysed candidates; null when none holds the coin. */
  top: positioningSideView
    .extend({
      /** Change of the net exposure since a day and a week ago; null without a reading then. */
      change24h: decimalString.nullable(),
      change7d: decimalString.nullable(),
    })
    .nullable(),
  /** The workspace's followed wallets; null when none holds the coin. */
  followed: positioningSideView.nullable(),
});
export type CoinPositioningView = z.infer<typeof coinPositioningView>;

export const positioningResponse = z.object({
  /** When the best candidates were last read; null before the first reading. */
  updatedAt: isoDate.nullable(),
  /** Candidates read at the last reading, and followed wallets with an account read. */
  topTraders: z.number().int(),
  followedTraders: z.number().int(),
  /** The most held first. */
  coins: z.array(coinPositioningView),
});
export type PositioningResponse = z.infer<typeof positioningResponse>;

export const positioningCoinQuery = z.object({
  /** The Hyperliquid coin: `BTC`, `kPEPE`. */
  coin: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9]{1,20}$/, 'Enter a coin symbol'),
});
export type PositioningCoinQuery = z.input<typeof positioningCoinQuery>;

/** A trader positioned on the coin: one of the best candidates, a followed wallet, or both. */
export const positionedTraderView = z.object({
  address: z.string(),
  /** The workspace's label, else the venue's name; null without either. */
  name: z.string().nullable(),
  followedId: uuid.nullable(),
  top: z.boolean(),
  side: z.enum(['long', 'short']),
  valueUsd: decimalString,
  /** Position value over the account value: above 1 with leverage; null when unknown. */
  accountShare: decimalString.nullable(),
  entryPrice: decimalString.nullable(),
  unrealizedPnl: decimalString,
  leverage: decimalString.nullable(),
});
export type PositionedTraderView = z.infer<typeof positionedTraderView>;

export const positioningCoinResponse = storyAsset.extend({
  /** The best candidates, hour by hour over the last week, oldest first. */
  history: z.array(z.object({ ts: isoDate, longs: z.number().int(), shorts: z.number().int(), netUsd: decimalString })),
  /** The largest positions first. */
  traders: z.array(positionedTraderView),
});
export type PositioningCoinResponse = z.infer<typeof positioningCoinResponse>;
