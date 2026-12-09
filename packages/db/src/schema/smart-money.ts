import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { tenants } from './tenancy.ts';

/**
 * Smart money (ADR 0032). A workspace follows public addresses (`followed_wallets`, tenant table
 * with forced RLS); what is read about them is GLOBAL, read once whoever follows them, written
 * only by the worker through SECURITY DEFINER functions owned by `defigents_tracker`.
 */

const TRACKED_ADDRESS = sql`'^0x[0-9a-f]{40}$'`;

/** Addresses a workspace follows: never part of its net worth, PnL or history. */
export const followedWallets = pgTable(
  'followed_wallets',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    /** 0x address in lower case. */
    address: text('address').notNull(),
    label: text('label').notNull(),
    note: text('note'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('followed_wallets_tenant_address').on(t.tenantId, t.address),
    check('followed_wallets_address', sql`${t.address} ~ ${TRACKED_ADDRESS}`),
    check('followed_wallets_label', sql`length(${t.label}) BETWEEN 1 AND 100`),
    check('followed_wallets_note', sql`length(${t.note}) <= 1000`),
  ],
);

/**
 * Every address someone follows, or followed: where the reading of each source is. The worker reads
 * only those still followed (`app.tracked_followed()`), never who follows them.
 */
export const trackedAddresses = pgTable(
  'tracked_addresses',
  {
    address: text('address').primaryKey(),
    /** First time anyone followed it. */
    since: timestamp('since', { withTimezone: true }).notNull().defaultNow(),
    /** Hyperliquid margin account value (main perp market), at `positions_at`. */
    perpAccountValue: numeric('perp_account_value'),
    positionsAt: timestamp('positions_at', { withTimezone: true }),
    /** Fills are read again from here: just after the last one stored. */
    fillsCursor: timestamp('fills_cursor', { withTimezone: true }),
    fillsAt: timestamp('fills_at', { withTimezone: true }),
    /** Account value and PnL curves per window: `{ day: [[ms, accountValue, pnl], ...], ... }`. */
    perpCurves: jsonb('perp_curves'),
    /** PnL of the last 7 and 30 days, from the curves. */
    perpPnlWeek: numeric('perp_pnl_week'),
    perpPnlMonth: numeric('perp_pnl_month'),
    curvesAt: timestamp('curves_at', { withTimezone: true }),
    perpError: text('perp_error'),
    perpErrorAt: timestamp('perp_error_at', { withTimezone: true }),
    /** EVM chains where the address is active (Alchemy chains only, ADR 0032), checked once a day. */
    evmChains: text('evm_chains').array(),
    chainsCheckedAt: timestamp('chains_checked_at', { withTimezone: true }),
    balancesAt: timestamp('balances_at', { withTimezone: true }),
    /** Last failure of the chain check or of the balances (a history step records its own). */
    evmError: text('evm_error'),
    evmErrorAt: timestamp('evm_error_at', { withTimezone: true }),
  },
  (t) => [check('tracked_addresses_address', sql`${t.address} ~ ${TRACKED_ADDRESS}`)],
);

/** Open Hyperliquid positions of the tracked addresses, replaced at every reading. */
export const trackedPerpPositions = pgTable(
  'tracked_perp_positions',
  {
    address: text('address')
      .notNull()
      .references(() => trackedAddresses.address, { onDelete: 'cascade' }),
    /** `venue:hyperliquid/perp:BTC` (ADR 0032). */
    asset: text('asset').notNull(),
    /** `long` or `short`. */
    side: text('side').notNull(),
    /** Coins, positive. */
    size: numeric('size').notNull(),
    entryPrice: numeric('entry_price'),
    /** USD notional. */
    value: numeric('value').notNull(),
    unrealizedPnl: numeric('unrealized_pnl').notNull(),
    leverage: numeric('leverage'),
    liquidationPrice: numeric('liquidation_price'),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.address, t.asset] }),
    check('tracked_perp_positions_side', sql`${t.side} IN ('long', 'short')`),
  ],
);

/**
 * The moves of the tracked addresses (GLOBAL hypertable): one row per order filled or transaction.
 * Fine enough to be replayed by the simulated copy (SM-3).
 */
export const trackedEvents = pgTable(
  'tracked_events',
  {
    ts: timestamp('ts', { withTimezone: true }).notNull(),
    address: text('address').notNull(),
    /** CAIP-2 id of where it happened: `venue:hyperliquid` or an EVM chain. */
    source: text('source').notNull(),
    /** Unique within the source and address: the order id, or the transaction hash and log index. */
    ref: text('ref').notNull(),
    /** `open`, `increase`, `reduce`, `close`, `flip` (perps); `swap`, `send`, `receive` (EVM). */
    kind: text('kind').notNull(),
    asset: text('asset').notNull(),
    /** `long` or `short` for perps (the side opened, grown or closed). */
    side: text('side'),
    /** Coins, positive, for perps; tokens, signed (negative left the wallet), for EVM. */
    quantity: numeric('quantity').notNull(),
    price: numeric('price'),
    valueUsd: numeric('value_usd'),
    /** Signed position after a perp order. */
    positionAfter: numeric('position_after'),
    /** Realised PnL net of fees (perps). */
    realizedPnl: numeric('realized_pnl'),
    fee: numeric('fee'),
    hash: text('hash'),
    /** The USD value uses today's price, not the price of the moment. */
    approximate: boolean('approximate').notNull().default(false),
  },
  (t) => [
    primaryKey({ columns: [t.address, t.source, t.ref, t.ts] }),
    // The feed: the newest moves of a few addresses.
    index('tracked_events_address_ts_idx').on(t.address, t.ts.desc()),
  ],
);

/**
 * Traders worth a look before following anyone (Discover): the venue's leaderboard
 * filtered, and the analysis of the most promising ones. Replaced every day.
 */
export const traderCandidates = pgTable(
  'trader_candidates',
  {
    address: text('address').primaryKey(),
    displayName: text('display_name'),
    accountValue: numeric('account_value').notNull(),
    pnlDay: numeric('pnl_day').notNull(),
    roiDay: numeric('roi_day').notNull(),
    pnlWeek: numeric('pnl_week').notNull(),
    roiWeek: numeric('roi_week').notNull(),
    pnlMonth: numeric('pnl_month').notNull(),
    roiMonth: numeric('roi_month').notNull(),
    volumeMonth: numeric('volume_month').notNull(),
    pnlAllTime: numeric('pnl_all_time').notNull(),
    roiAllTime: numeric('roi_all_time').notNull(),
    volumeAllTime: numeric('volume_all_time').notNull(),
    /** Position in the analysis order (0 first); null when it is not analysed. */
    analysisRank: integer('analysis_rank'),
    listedAt: timestamp('listed_at', { withTimezone: true }).notNull().defaultNow(),
    analyzedAt: timestamp('analyzed_at', { withTimezone: true }),
    analysisError: text('analysis_error'),
    positiveFortnights: smallint('positive_fortnights'),
    fortnights: smallint('fortnights'),
    return30d: numeric('return_30d'),
    return90d: numeric('return_90d'),
    maxDrawdown: numeric('max_drawdown'),
    /** `long`, `short`, `neutral` or `flat`. */
    direction: text('direction'),
    /** Open positions' value over the account value. */
    leverage: numeric('leverage'),
    openPositions: smallint('open_positions'),
    /** `holder`, `swing`, `day-trader`, `scalper`, `market-maker`, `bot` or `inactive`. */
    style: text('style'),
    fillsPerDay: numeric('fills_per_day'),
    medianHoldHours: numeric('median_hold_hours'),
    makerShare: numeric('maker_share'),
    /** Set when the address is a vault of the venue (a badge and a filter in Discover): its name, leader, deposits, APR. */
    vaultName: text('vault_name'),
    vaultLeader: text('vault_leader'),
    vaultTvl: numeric('vault_tvl'),
    vaultApr: numeric('vault_apr'),
  },
  (t) => [
    check('trader_candidates_address', sql`${t.address} ~ ${TRACKED_ADDRESS}`),
    check(
      'trader_candidates_vault',
      sql`(${t.vaultName} IS NULL) = (${t.vaultTvl} IS NULL) AND (${t.vaultName} IS NULL) = (${t.vaultLeader} IS NULL)`,
    ),
    index('trader_candidates_rank_idx').on(t.analysisRank),
  ],
);

/** Latest EVM balances of the tracked addresses, replaced every hour (priced, without spam). */
export const trackedBalances = pgTable(
  'tracked_balances',
  {
    address: text('address')
      .notNull()
      .references(() => trackedAddresses.address, { onDelete: 'cascade' }),
    chainId: text('chain_id').notNull(),
    /** CAIP-19 asset id. */
    asset: text('asset').notNull(),
    /** Tokens, exact decimal. */
    quantity: numeric('quantity').notNull(),
    priceUsd: numeric('price_usd'),
    valueUsd: numeric('value_usd'),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.address, t.asset] })],
);

/** Progress of the EVM history of a tracked address on one chain (the adapter's opaque state). */
export const trackedSync = pgTable(
  'tracked_sync',
  {
    address: text('address')
      .notNull()
      .references(() => trackedAddresses.address, { onDelete: 'cascade' }),
    chainId: text('chain_id').notNull(),
    state: text('state'),
    /** Read down to the day the address was first followed. */
    complete: boolean('complete').notNull().default(false),
    lastError: text('last_error'),
    syncedAt: timestamp('synced_at', { withTimezone: true }),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.address, t.chainId] })],
);

/**
 * Traders a provider labels as smart money (Nansen, ADR 0032), with the provider's numbers:
 * replaced as a whole for each source every day.
 */
export const smartMoneyLists = pgTable(
  'smart_money_lists',
  {
    source: text('source').notNull(),
    /** `hyperliquid` or `evm`. */
    scope: text('scope').notNull(),
    address: text('address').notNull(),
    label: text('label'),
    /** PnL over the provider's window (30 days), USD. */
    pnlUsd: numeric('pnl_usd').notNull(),
    roi: numeric('roi'),
    trades: integer('trades'),
    /** Position in the provider's list (0 first). */
    rank: integer('rank').notNull(),
    listedAt: timestamp('listed_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.source, t.scope, t.address] }),
    check('smart_money_lists_scope', sql`${t.scope} IN ('hyperliquid', 'evm')`),
    check('smart_money_lists_address', sql`${t.address} ~ ${TRACKED_ADDRESS}`),
  ],
);

/**
 * Open positions of the best analysed candidates (SM-2b, ADR 0033): the cohort the positioning is
 * counted on. Replaced as a whole every 15 minutes with what could be read.
 */
export const candidatePositions = pgTable(
  'candidate_positions',
  {
    address: text('address')
      .notNull()
      .references(() => traderCandidates.address, { onDelete: 'cascade' }),
    /** `venue:hyperliquid/perp:BTC`. */
    asset: text('asset').notNull(),
    /** `long` or `short`. */
    side: text('side').notNull(),
    /** Coins, positive. */
    size: numeric('size').notNull(),
    entryPrice: numeric('entry_price'),
    /** USD notional. */
    value: numeric('value').notNull(),
    unrealizedPnl: numeric('unrealized_pnl').notNull(),
    leverage: numeric('leverage'),
    /** The trader's account value when read: what the position weighs on it. */
    accountValue: numeric('account_value').notNull(),
    readAt: timestamp('read_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.address, t.asset] }),
    check('candidate_positions_side', sql`${t.side} IN ('long', 'short')`),
    index('candidate_positions_asset_idx').on(t.asset),
  ],
);

/**
 * How a cohort of traders is positioned on each coin, hour by hour (hypertable): the last reading
 * of the hour. The series the 24-hour and 7-day changes are read from.
 */
export const positioningHistory = pgTable(
  'positioning_history',
  {
    /** Start of the hour. */
    ts: timestamp('ts', { withTimezone: true }).notNull(),
    /** `top`: the best analysed candidates. */
    cohort: text('cohort').notNull(),
    asset: text('asset').notNull(),
    longs: smallint('longs').notNull(),
    shorts: smallint('shorts').notNull(),
    longUsd: numeric('long_usd').notNull(),
    shortUsd: numeric('short_usd').notNull(),
    /** Traders of the cohort read that hour (with or without a position on the coin). */
    traders: smallint('traders').notNull(),
  },
  (t) => [primaryKey({ columns: [t.cohort, t.asset, t.ts] })],
);
