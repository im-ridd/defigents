import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { managedWallets } from './agents.ts';
import { bots } from './bots.ts';
import { users } from './tenancy.ts';

/**
 * Trading on venues (ADR 0042, Agents 3). Security (RLS, grants, the signer role) lives in the
 * hand-written migration next to these tables.
 */

/**
 * A mandate (tenant table, forced RLS): what the signer may sign that opens risk for one managed
 * wallet on one venue or chain. Born from a user action with the passkey; the app may only revoke
 * it. The signer reads it on its own and keeps what it signed inside it in `venue_signatures`.
 *
 * Kind `orders` (Agents 3-4): `markets` is a JSON array of `{ asset, venueRef, maxBuyPrice,
 * minSellPrice }`: the venue's own id of the market (Hyperliquid: the asset index) is what the
 * signer matches against the action, and the prices bound what an order may pay or take (decimal
 * strings, null when not bounded).
 *
 * Kind `swap` (Agents 3-8): `venue` is the CAIP-2 of the chain, `sell_asset` / `buy_asset` CAIP-19,
 * and the mandate allows selling up to `max_sell` for at least `min_buy` in proportion (base units).
 * `reduce_only` marks an exit the user set (a stop): it may still swap while the wallet is paused.
 *
 * A live bot's mandate (Agents 4-7) is an `orders` mandate with `bot_id` set: written when the bot
 * starts or is renewed, revoked when it stops or is renewed.
 */
export const tradeMandates = pgTable(
  'trade_mandates',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull(),
    walletId: uuid('managed_wallet_id').notNull(),
    /** `orders` (venue orders) or `swap`. */
    kind: text('kind').notNull().default('orders'),
    /** CAIP-2 of the venue (`venue:hyperliquid`), or of the chain for a swap. */
    venue: text('venue').notNull(),
    /** `mainnet` or `testnet`. */
    network: text('network').notNull(),
    /** Orders only, like `sides`, the notionals and the leverage. */
    markets: jsonb('markets'),
    /** `buy`, `sell` or both. */
    sides: text('sides').array(),
    /** In the quote currency (USDC on Hyperliquid): limit price × size of one order, and of all. */
    maxOrderNotional: numeric('max_order_notional', { precision: 38, scale: 18 }),
    maxTotalNotional: numeric('max_total_notional', { precision: 38, scale: 18 }),
    maxLeverage: integer('max_leverage'),
    /** Swaps only: CAIP-19 of what is sold and bought, and the amounts in base units. */
    sellAsset: text('sell_asset'),
    buyAsset: text('buy_asset'),
    maxSell: numeric('max_sell', { precision: 78, scale: 0 }),
    minBuy: numeric('min_buy', { precision: 78, scale: 0 }),
    /** Isolated margin unless this is set. */
    crossMargin: boolean('cross_margin').notNull().default(false),
    /** Stops and take profits on a position: its orders may only reduce it. */
    reduceOnly: boolean('reduce_only').notNull().default(false),
    /** The live bot this mandate is for (Agents 4-7); null for a manual order's. */
    botId: uuid('bot_id').references(() => bots.id, { onDelete: 'set null' }),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
  },
  (t) => [
    foreignKey({
      name: 'trade_mandates_wallet_fk',
      columns: [t.tenantId, t.walletId],
      foreignColumns: [managedWallets.tenantId, managedWallets.id],
    }).onDelete('cascade'),
    index('trade_mandates_wallet_idx').on(t.tenantId, t.walletId, t.createdAt),
    index('trade_mandates_bot_idx')
      .on(t.botId, t.createdAt)
      .where(sql`${t.botId} IS NOT NULL`),
    check('trade_mandates_kind', sql`${t.kind} IN ('orders', 'swap')`),
    check('trade_mandates_network', sql`${t.network} IN ('mainnet', 'testnet')`),
    check(
      'trade_mandates_orders',
      sql`${t.kind} <> 'orders' OR (
        jsonb_typeof(${t.markets}) = 'array' AND jsonb_array_length(${t.markets}) > 0
        AND cardinality(${t.sides}) BETWEEN 1 AND 2 AND ${t.sides} <@ ARRAY['buy', 'sell']::text[]
        AND ${t.maxOrderNotional} > 0 AND ${t.maxTotalNotional} >= ${t.maxOrderNotional}
        AND ${t.maxLeverage} BETWEEN 1 AND 100
        AND ${t.sellAsset} IS NULL AND ${t.buyAsset} IS NULL AND ${t.maxSell} IS NULL AND ${t.minBuy} IS NULL)`,
    ),
    check(
      'trade_mandates_swap',
      sql`${t.kind} <> 'swap' OR (
        ${t.network} = 'mainnet' AND ${t.sellAsset} IS NOT NULL AND ${t.buyAsset} IS NOT NULL
        AND ${t.sellAsset} <> ${t.buyAsset} AND ${t.maxSell} > 0 AND ${t.minBuy} >= 0
        AND ${t.markets} IS NULL AND ${t.sides} IS NULL AND ${t.maxOrderNotional} IS NULL
        AND ${t.maxTotalNotional} IS NULL AND ${t.maxLeverage} IS NULL AND NOT ${t.crossMargin})`,
    ),
  ],
);

/**
 * A trading key of a managed wallet on a venue (ADR 0042: Hyperliquid's agent wallet), generated and
 * sealed by the signer like the wallets' own keys. Signer role only. A renewal makes a new key and the
 * old one `replaced`: an address is never used again, since the venue may forget its nonces.
 */
export const venueKeys = pgTable(
  'venue_keys',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull(),
    walletId: uuid('managed_wallet_id').notNull(),
    venue: text('venue').notNull(),
    network: text('network').notNull(),
    /** Address of the key: lowercase hex, or base58 for the venues on Solana. */
    address: text('address').notNull(),
    dek: text('dek').notNull(),
    secret: text('secret').notNull(),
    /** `pending`: made, but the venue has not accepted it yet; the signer does not trade with it. */
    state: text('state').notNull().default('active'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    replacedAt: timestamp('replaced_at', { withTimezone: true }),
  },
  (t) => [
    foreignKey({
      name: 'venue_keys_wallet_fk',
      columns: [t.tenantId, t.walletId],
      foreignColumns: [managedWallets.tenantId, managedWallets.id],
    }).onDelete('cascade'),
    uniqueIndex('venue_keys_address_idx').on(t.address),
    uniqueIndex('venue_keys_active_idx')
      .on(t.tenantId, t.walletId, t.venue, t.network)
      .where(sql`${t.state} = 'active'`),
    uniqueIndex('venue_keys_pending_idx')
      .on(t.tenantId, t.walletId, t.venue, t.network)
      .where(sql`${t.state} = 'pending'`),
    check('venue_keys_network', sql`${t.network} IN ('mainnet', 'testnet')`),
    check('venue_keys_state', sql`${t.state} IN ('pending', 'active', 'replaced')`),
  ],
);

/**
 * The last nonce the signer gave each signing address on a venue (Hyperliquid keeps nonces per
 * signer). Signer role only; no tenant: one address, one counter.
 */
export const venueNonces = pgTable(
  'venue_nonces',
  {
    venue: text('venue').notNull(),
    network: text('network').notNull(),
    signer: text('signer').notNull(),
    lastNonce: bigint('last_nonce', { mode: 'bigint' }).notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ name: 'venue_nonces_pkey', columns: [t.venue, t.network, t.signer] })],
);

/**
 * What the signer signed on venues and chains (signer role only, written before the signature leaves
 * it): how much of each mandate is used, and the platform's caps per wallet per day and per minute.
 * `notional` (USD for swaps) counts only what opens risk; reduce-only orders and cancels count zero.
 * For a swap `venue` is the chain and `amount` what it sold in base units (a swap mandate's use).
 */
export const venueSignatures = pgTable(
  'venue_signatures',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull(),
    walletId: uuid('managed_wallet_id').notNull(),
    venue: text('venue').notNull(),
    network: text('network').notNull(),
    purpose: text('purpose').notNull(),
    mandateId: uuid('mandate_id'),
    /** Orders in the action that open risk. */
    opening: integer('opening').notNull().default(0),
    notional: numeric('notional', { precision: 38, scale: 18 }).notNull().default('0'),
    amount: numeric('amount', { precision: 78, scale: 0 }).notNull().default('0'),
    signedAt: timestamp('signed_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: 'venue_signatures_wallet_fk',
      columns: [t.tenantId, t.walletId],
      foreignColumns: [managedWallets.tenantId, managedWallets.id],
    }).onDelete('cascade'),
    index('venue_signatures_wallet_idx').on(t.tenantId, t.walletId, t.signedAt),
    index('venue_signatures_mandate_idx')
      .on(t.mandateId)
      .where(sql`${t.mandateId} IS NOT NULL`),
    check(
      'venue_signatures_purpose',
      sql`${t.purpose} IN ('venue-order', 'venue-cancel', 'venue-agent', 'venue-withdraw', 'venue-deposit', 'venue-transfer', 'swap', 'approve')`,
    ),
  ],
);

const ORDER_STATUS_CHECK = sql.raw(
  `('pending', 'submitted', 'open', 'partially_filled', 'filled', 'cancelled', 'rejected', 'expired', 'unknown')`,
);

/**
 * An order on a venue (tenant table, forced RLS; ADR 0042). Written with its id before it is signed:
 * the venue's client id comes from the id, so a send that timed out is looked up, never sent again.
 * The API writes it (with the passkey, in 3-6b) as `pending`; the engine moves it through its life.
 * `order_type` is the order's `OrderType` of `core` as JSON (exact decimals as strings).
 */
export const tradeOrders = pgTable(
  'trade_orders',
  {
    id: uuid('id').primaryKey(),
    tenantId: uuid('tenant_id').notNull(),
    walletId: uuid('managed_wallet_id').notNull(),
    venue: text('venue').notNull(),
    network: text('network').notNull(),
    /** CAIP-19 of the market. */
    market: text('market').notNull(),
    side: text('side').notNull(),
    size: numeric('size', { precision: 38, scale: 18 }).notNull(),
    orderType: jsonb('order_type').notNull(),
    reduceOnly: boolean('reduce_only').notNull().default(false),
    /** Set on the market before the order is sent, when it opens risk. */
    leverage: integer('leverage'),
    crossMargin: boolean('cross_margin').notNull().default(false),
    /** `native` (the venue holds it) or `synthetic` (the engine watches the price). */
    execution: text('execution').notNull(),
    status: text('status').notNull().default('pending'),
    filled: numeric('filled', { precision: 38, scale: 18 }).notNull().default('0'),
    venueOrderId: text('venue_order_id'),
    /** The id it was signed with, where the signer picks one (Arch): written before it is sent. */
    sentAs: text('sent_as'),
    reason: text('reason'),
    /** The venue refuses the signed action after this. */
    sendBy: timestamp('send_by', { withTimezone: true }),
    /** The user asked to cancel it (3-6b): the engine sends the cancel and the venue says when it is done. */
    cancelRequestedAt: timestamp('cancel_requested_at', { withTimezone: true }),
    /** A take profit or stop sent together with its entry (same action). */
    parentId: uuid('parent_order_id'),
    /**
     * The order this one waits for or belongs to (3-7a): a take profit step or a managed exit waits
     * for its entry to fill; a stop or close the engine placed belongs to its managed exit.
     */
    managedBy: uuid('managed_by'),
    /** The order this one takes the place of, at another price (8-4d, ADR 0053). */
    replaces: uuid('replaces'),
    /** What the engine remembers of a managed exit between rounds (best price, stop placed). */
    engineState: jsonb('engine_state'),
    /** For an order the engine placed: when it saw the condition (the trigger-to-send latency). */
    triggeredAt: timestamp('triggered_at', { withTimezone: true }),
    /** When the venue answered the send (the send latency). */
    answeredAt: timestamp('answered_at', { withTimezone: true }),
    mandateId: uuid('mandate_id').references(() => tradeMandates.id, { onDelete: 'set null' }),
    /**
     * Who asked for it (3-7b): `user` (the user's orders and the exits they set, with the stops the
     * engine keeps for those), `flatten` (closing everything), `guard` (the liquidation guard), `bot`
     * (a live bot's entries, exits and closes, with the stops the engine keeps for them; 4-7).
     */
    origin: text('origin').notNull().default('user'),
    /** The live bot that placed it (origin `bot`). */
    botId: uuid('bot_id').references(() => bots.id, { onDelete: 'set null' }),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    submittedAt: timestamp('submitted_at', { withTimezone: true }),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: 'trade_orders_wallet_fk',
      columns: [t.tenantId, t.walletId],
      foreignColumns: [managedWallets.tenantId, managedWallets.id],
    }).onDelete('cascade'),
    foreignKey({ name: 'trade_orders_parent_fk', columns: [t.parentId], foreignColumns: [t.id] }).onDelete('cascade'),
    foreignKey({ name: 'trade_orders_managed_by_fk', columns: [t.managedBy], foreignColumns: [t.id] }).onDelete(
      'cascade',
    ),
    foreignKey({ name: 'trade_orders_replaces_fk', columns: [t.replaces], foreignColumns: [t.id] }).onDelete(
      'set null',
    ),
    index('trade_orders_replaces_idx')
      .on(t.replaces)
      .where(sql`${t.replaces} IS NOT NULL`),
    index('trade_orders_managed_by_idx')
      .on(t.managedBy)
      .where(sql`${t.managedBy} IS NOT NULL`),
    index('trade_orders_wallet_idx').on(t.tenantId, t.walletId, t.createdAt),
    index('trade_orders_live_idx')
      .on(t.tenantId, t.walletId)
      .where(sql`${t.status} IN ('pending', 'submitted', 'open', 'partially_filled', 'unknown')`),
    uniqueIndex('trade_orders_venue_order_idx')
      .on(t.walletId, t.venue, t.network, t.venueOrderId)
      .where(sql`${t.venueOrderId} IS NOT NULL`),
    check('trade_orders_network', sql`${t.network} IN ('mainnet', 'testnet')`),
    check('trade_orders_side', sql`${t.side} IN ('buy', 'sell')`),
    check('trade_orders_execution', sql`${t.execution} IN ('native', 'synthetic')`),
    check('trade_orders_status', sql`${t.status} IN ${ORDER_STATUS_CHECK}`),
    check('trade_orders_size', sql`${t.size} > 0 AND ${t.filled} >= 0 AND ${t.filled} <= ${t.size}`),
    check('trade_orders_leverage', sql`${t.leverage} IS NULL OR ${t.leverage} BETWEEN 1 AND 100`),
    check('trade_orders_type', sql`jsonb_typeof(${t.orderType}) = 'object'`),
    check('trade_orders_origin', sql`${t.origin} IN ('user', 'flatten', 'guard', 'bot')`),
    // A bot's order may outlive its bot's row (set null), never point at one without being its.
    check('trade_orders_bot', sql`${t.botId} IS NULL OR ${t.origin} = 'bot'`),
    index('trade_orders_bot_idx')
      .on(t.botId, t.createdAt)
      .where(sql`${t.botId} IS NOT NULL`),
    index('trade_orders_guard_idx')
      .on(t.walletId, t.market, t.createdAt)
      .where(sql`${t.origin} = 'guard'`),
  ],
);

/**
 * A trade on the account of a managed wallet, as the venue reports it: price and fee exact. The same
 * fill read twice is stored once (the venue's id). `orderId` is ours when the fill is of one of our
 * orders; `kind` tells a liquidation or an auto-deleveraging from a trade.
 */
export const tradeFills = pgTable(
  'trade_fills',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull(),
    walletId: uuid('managed_wallet_id').notNull(),
    venue: text('venue').notNull(),
    network: text('network').notNull(),
    /** The venue's id of the fill (Hyperliquid: `tid`). */
    fillId: text('fill_id').notNull(),
    orderId: uuid('order_id').references(() => tradeOrders.id, { onDelete: 'set null' }),
    venueOrderId: text('venue_order_id').notNull(),
    market: text('market').notNull(),
    side: text('side').notNull(),
    size: numeric('size', { precision: 38, scale: 18 }).notNull(),
    price: numeric('price', { precision: 38, scale: 18 }).notNull(),
    /** In the quote currency; negative for a rebate. */
    fee: numeric('fee', { precision: 38, scale: 18 }).notNull(),
    /** Profit or loss the venue booked on the part of the position it closed. */
    closedPnl: numeric('closed_pnl', { precision: 38, scale: 18 }).notNull().default('0'),
    kind: text('kind').notNull().default('trade'),
    at: timestamp('at', { withTimezone: true }).notNull(),
  },
  (t) => [
    foreignKey({
      name: 'trade_fills_wallet_fk',
      columns: [t.tenantId, t.walletId],
      foreignColumns: [managedWallets.tenantId, managedWallets.id],
    }).onDelete('cascade'),
    uniqueIndex('trade_fills_venue_idx').on(t.walletId, t.venue, t.network, t.fillId),
    index('trade_fills_wallet_idx').on(t.tenantId, t.walletId, t.at),
    index('trade_fills_order_idx')
      .on(t.orderId)
      .where(sql`${t.orderId} IS NOT NULL`),
    check('trade_fills_network', sql`${t.network} IN ('mainnet', 'testnet')`),
    check('trade_fills_side', sql`${t.side} IN ('buy', 'sell')`),
    check('trade_fills_size', sql`${t.size} > 0 AND ${t.price} > 0`),
    check('trade_fills_kind', sql`${t.kind} IN ('trade', 'liquidation', 'adl')`),
  ],
);

/**
 * A position as the venue holds it now (the venue is the truth): one row per open market, written
 * at each reconciliation; a market closed since is deleted.
 */
export const tradePositions = pgTable(
  'trade_positions',
  {
    tenantId: uuid('tenant_id').notNull(),
    walletId: uuid('managed_wallet_id').notNull(),
    venue: text('venue').notNull(),
    network: text('network').notNull(),
    market: text('market').notNull(),
    /** Signed: positive long, negative short. */
    size: numeric('size', { precision: 38, scale: 18 }).notNull(),
    entryPrice: numeric('entry_price', { precision: 38, scale: 18 }),
    liquidationPrice: numeric('liquidation_price', { precision: 38, scale: 18 }),
    leverage: integer('leverage'),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ name: 'trade_positions_pkey', columns: [t.walletId, t.venue, t.network, t.market] }),
    foreignKey({
      name: 'trade_positions_wallet_fk',
      columns: [t.tenantId, t.walletId],
      foreignColumns: [managedWallets.tenantId, managedWallets.id],
    }).onDelete('cascade'),
    index('trade_positions_tenant_idx').on(t.tenantId, t.walletId),
    check('trade_positions_network', sql`${t.network} IN ('mainnet', 'testnet')`),
    check('trade_positions_size', sql`${t.size} <> 0`),
  ],
);

/** A funding payment on a position (signed: positive received, negative paid), in the quote currency. */
export const tradeFunding = pgTable(
  'trade_funding',
  {
    tenantId: uuid('tenant_id').notNull(),
    walletId: uuid('managed_wallet_id').notNull(),
    venue: text('venue').notNull(),
    network: text('network').notNull(),
    market: text('market').notNull(),
    at: timestamp('at', { withTimezone: true }).notNull(),
    amount: numeric('amount', { precision: 38, scale: 18 }).notNull(),
    rate: numeric('rate', { precision: 38, scale: 18 }).notNull(),
    /** Signed size of the position paid on. */
    size: numeric('size', { precision: 38, scale: 18 }).notNull(),
  },
  (t) => [
    primaryKey({ name: 'trade_funding_pkey', columns: [t.walletId, t.venue, t.network, t.market, t.at] }),
    foreignKey({
      name: 'trade_funding_wallet_fk',
      columns: [t.tenantId, t.walletId],
      foreignColumns: [managedWallets.tenantId, managedWallets.id],
    }).onDelete('cascade'),
    index('trade_funding_tenant_idx').on(t.tenantId, t.walletId, t.at),
    check('trade_funding_network', sql`${t.network} IN ('mainnet', 'testnet')`),
  ],
);

/**
 * What a managed wallet's account on a venue was worth (Agents 3-10f): margin with open profit plus
 * the quote currency on its spot side, in the quote currency. One row an hour from the worker's
 * snapshot, the venue's own history at the first reading: the wallet's value over time includes it.
 */
export const venueAccountValues = pgTable(
  'venue_account_values',
  {
    tenantId: uuid('tenant_id').notNull(),
    walletId: uuid('managed_wallet_id').notNull(),
    venue: text('venue').notNull(),
    network: text('network').notNull(),
    at: timestamp('at', { withTimezone: true }).notNull(),
    value: numeric('value', { precision: 38, scale: 18 }).notNull(),
  },
  (t) => [
    primaryKey({ name: 'venue_account_values_pkey', columns: [t.walletId, t.venue, t.network, t.at] }),
    foreignKey({
      name: 'venue_account_values_wallet_fk',
      columns: [t.tenantId, t.walletId],
      foreignColumns: [managedWallets.tenantId, managedWallets.id],
    }).onDelete('cascade'),
    index('venue_account_values_tenant_idx').on(t.tenantId, t.walletId, t.at),
    check('venue_account_values_network', sql`${t.network} IN ('mainnet', 'testnet')`),
    check('venue_account_values_value', sql`${t.value} >= 0`),
  ],
);

/**
 * What the engine noticed and did not just apply (ADR 0042: every difference stays recorded): an
 * order or a fill that is not ours, an order the venue saw differently or never answered for, a risk
 * refusal.
 */
export const tradeEvents = pgTable(
  'trade_events',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull(),
    walletId: uuid('managed_wallet_id').notNull(),
    venue: text('venue').notNull(),
    network: text('network').notNull(),
    orderId: uuid('order_id').references(() => tradeOrders.id, { onDelete: 'set null' }),
    kind: text('kind').notNull(),
    details: jsonb('details').notNull().default({}),
    at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: 'trade_events_wallet_fk',
      columns: [t.tenantId, t.walletId],
      foreignColumns: [managedWallets.tenantId, managedWallets.id],
    }).onDelete('cascade'),
    index('trade_events_wallet_idx').on(t.tenantId, t.walletId, t.at),
    check(
      'trade_events_kind',
      sql`${t.kind} IN ('foreign-order', 'foreign-fill', 'order-corrected', 'order-conflict', 'order-unanswered', 'risk-refused', 'signer-refused')`,
    ),
  ],
);

/**
 * "Flatten" of a managed wallet on a venue (tenant table, forced RLS; Agents 3-7b): cancel every
 * order and close every position at the market. The API writes the request (no passkey: it only
 * reduces risk); the engine carries it out until the account is flat, or gives up and says why.
 * One open at a time per wallet and venue.
 */
export const tradeFlattens = pgTable(
  'trade_flattens',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull(),
    walletId: uuid('managed_wallet_id').notNull(),
    venue: text('venue').notNull(),
    network: text('network').notNull(),
    /** `wallet` (from its page) or `all` (Flatten all, which also pauses Agents). */
    scope: text('scope').notNull(),
    /** `open` while the engine works on it, then `done` or `failed`. */
    status: text('status').notNull().default('open'),
    /** Closing orders the engine placed. */
    closes: integer('closes').notNull().default(0),
    /** Positions it found to close. */
    positions: integer('positions').notNull().default(0),
    reason: text('reason'),
    requestedBy: uuid('requested_by').references(() => users.id, { onDelete: 'set null' }),
    requestedAt: timestamp('requested_at', { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
  },
  (t) => [
    foreignKey({
      name: 'trade_flattens_wallet_fk',
      columns: [t.tenantId, t.walletId],
      foreignColumns: [managedWallets.tenantId, managedWallets.id],
    }).onDelete('cascade'),
    index('trade_flattens_wallet_idx').on(t.tenantId, t.walletId, t.requestedAt),
    uniqueIndex('trade_flattens_open_idx')
      .on(t.walletId, t.venue, t.network)
      .where(sql`${t.status} = 'open'`),
    check('trade_flattens_network', sql`${t.network} IN ('mainnet', 'testnet')`),
    check('trade_flattens_scope', sql`${t.scope} IN ('wallet', 'all')`),
    check('trade_flattens_status', sql`${t.status} IN ('open', 'done', 'failed')`),
    check('trade_flattens_counts', sql`${t.closes} >= 0 AND ${t.positions} >= 0`),
  ],
);

/**
 * The liquidation guard of a managed wallet (tenant table, forced RLS; Agents 3-7b): alert when a
 * position nears its liquidation price, then reduce it. No row means the defaults (on, alert at 10%,
 * reduce a quarter at 5%).
 */
export const liquidationGuards = pgTable(
  'liquidation_guards',
  {
    tenantId: uuid('tenant_id').notNull(),
    walletId: uuid('managed_wallet_id').primaryKey(),
    enabled: boolean('enabled').notNull().default(true),
    /** Basis points of the mark: 1000 = 10%. */
    alertBps: integer('alert_bps').notNull().default(1000),
    reduceBps: integer('reduce_bps').notNull().default(500),
    reducePercent: integer('reduce_percent').notNull().default(25),
    updatedBy: uuid('updated_by').references(() => users.id, { onDelete: 'set null' }),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: 'liquidation_guards_wallet_fk',
      columns: [t.tenantId, t.walletId],
      foreignColumns: [managedWallets.tenantId, managedWallets.id],
    }).onDelete('cascade'),
    index('liquidation_guards_tenant_idx').on(t.tenantId),
    check('liquidation_guards_alert', sql`${t.alertBps} BETWEEN 200 AND 5000`),
    check('liquidation_guards_reduce', sql`${t.reduceBps} >= 100 AND ${t.reduceBps} < ${t.alertBps}`),
    check('liquidation_guards_percent', sql`${t.reducePercent} BETWEEN 10 AND 100`),
  ],
);

/**
 * Which engine serves which managed wallet (global, no tenant: wallet ids are unique). Written only
 * by `app.engine_claim` and `app.engine_release` (scheduler role): two engines never work on the
 * same wallet, during a deploy either.
 */
export const engineLeases = pgTable('engine_leases', {
  walletId: uuid('managed_wallet_id').primaryKey(),
  holder: text('holder').notNull(),
  claimedAt: timestamp('claimed_at', { withTimezone: true }).notNull().defaultNow(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
});

const SWAP_STATUS_CHECK = sql.raw(
  `('armed', 'pending', 'approving', 'sent', 'confirmed', 'failed', 'cancelled', 'expired')`,
);
const SWAP_KIND_CHECK = sql.raw(`('market', 'limit-buy', 'limit-sell', 'stop-loss')`);

/**
 * A swap of a managed wallet (tenant table, forced RLS; Agents 3-8). The API writes it with its
 * one-time mandate (passkey); the engine carries it out: the token's approval when needed, a fresh
 * route, the signer's signature, the broadcast, the confirmation. Amounts in base units. The hash of
 * each transaction is written before it is broadcast, so a send without an answer is followed, never
 * signed again.
 *
 * A synthetic order (Agents 3-9: limit buy, limit sell, stop loss) waits `armed` for its price; its
 * mandate's least-bought is the user's worst price, so the engine can swap only at that or better.
 */
export const swapOrders = pgTable(
  'swap_orders',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull(),
    walletId: uuid('managed_wallet_id').notNull(),
    /** CAIP-2 of the chain. */
    chain: text('chain').notNull(),
    sellAsset: text('sell_asset').notNull(),
    buyAsset: text('buy_asset').notNull(),
    sellAmount: numeric('sell_amount', { precision: 78, scale: 0 }).notNull(),
    /** The least it must give: the user's worst price, also in its mandate. */
    minBuy: numeric('min_buy', { precision: 78, scale: 0 }).notNull(),
    /** What the user's quote expected. */
    quotedBuy: numeric('quoted_buy', { precision: 78, scale: 0 }).notNull(),
    slippageBps: integer('slippage_bps').notNull(),
    mandateId: uuid('mandate_id').references(() => tradeMandates.id, { onDelete: 'set null' }),
    status: text('status').notNull().default('pending'),
    /** The route that was signed and the least it gives. */
    provider: text('provider'),
    router: text('router'),
    routeMinBuy: numeric('route_min_buy', { precision: 78, scale: 0 }),
    /** The network fee expected for the swap, in the chain's coin (base units). */
    fee: numeric('fee', { precision: 78, scale: 0 }),
    approveTxHash: text('approve_tx_hash'),
    approveSentAt: timestamp('approve_sent_at', { withTimezone: true }),
    txHash: text('tx_hash'),
    sentAt: timestamp('sent_at', { withTimezone: true }),
    reason: text('reason'),
    /** `user` (manual swaps); the synthetic orders of 3-9 add theirs. */
    origin: text('origin').notNull().default('user'),
    /** `market`, or the synthetic order it is (3-9). */
    kind: text('kind').notNull().default('market'),
    /** Synthetic orders: the price that fires it and the worst price accepted (other token per priced token). */
    triggerPrice: numeric('trigger_price'),
    worstPrice: numeric('worst_price'),
    /** When its price was reached, and the price seen then. */
    triggeredAt: timestamp('triggered_at', { withTimezone: true }),
    triggeredPrice: numeric('triggered_price'),
    /** The last time its price was reached but no route gave the worst price: it stays armed. */
    missedAt: timestamp('missed_at', { withTimezone: true }),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    cancelRequestedAt: timestamp('cancel_requested_at', { withTimezone: true }),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
  },
  (t) => [
    foreignKey({
      name: 'swap_orders_wallet_fk',
      columns: [t.tenantId, t.walletId],
      foreignColumns: [managedWallets.tenantId, managedWallets.id],
    }).onDelete('cascade'),
    index('swap_orders_wallet_idx').on(t.tenantId, t.walletId, t.createdAt),
    index('swap_orders_live_idx')
      .on(t.tenantId, t.walletId)
      .where(sql`${t.status} IN ('armed', 'pending', 'approving', 'sent')`),
    check('swap_orders_status', sql`${t.status} IN ${SWAP_STATUS_CHECK}`),
    check('swap_orders_assets', sql`${t.sellAsset} <> ${t.buyAsset}`),
    check('swap_orders_amounts', sql`${t.sellAmount} > 0 AND ${t.minBuy} > 0 AND ${t.quotedBuy} >= ${t.minBuy}`),
    check('swap_orders_slippage', sql`${t.slippageBps} BETWEEN 1 AND 1000`),
    check('swap_orders_origin', sql`${t.origin} IN ('user')`),
    check('swap_orders_kind', sql`${t.kind} IN ${SWAP_KIND_CHECK}`),
    check(
      'swap_orders_trigger',
      sql`CASE WHEN ${t.kind} = 'market' THEN ${t.triggerPrice} IS NULL AND ${t.worstPrice} IS NULL AND ${t.status} <> 'armed' ELSE COALESCE(${t.triggerPrice} > 0 AND ${t.worstPrice} > 0, false) END`,
    ),
  ],
);
