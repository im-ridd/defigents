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
import { users } from './tenancy.ts';

/**
 * Trading on venues (ADR 0042, Agents 3). Security (RLS, grants, the signer role) lives in the
 * hand-written migration next to these tables.
 */

/**
 * A mandate (tenant table, forced RLS): what the signer may sign that opens risk for one managed
 * wallet on one venue. Born from a user action with the passkey; the app may only revoke it. The
 * signer reads it on its own and keeps what it signed inside it in `venue_signatures`.
 *
 * `markets` is a JSON array of `{ asset, venueRef, maxBuyPrice, minSellPrice }`: the venue's own id
 * of the market (Hyperliquid: the asset index) is what the signer matches against the action, and
 * the prices bound what an order may pay or take (decimal strings, null when not bounded).
 */
export const tradeMandates = pgTable(
  'trade_mandates',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull(),
    walletId: uuid('managed_wallet_id').notNull(),
    /** `orders` for now; swaps get their own kind with their block. */
    kind: text('kind').notNull().default('orders'),
    /** CAIP-2 of the venue (`venue:hyperliquid`). */
    venue: text('venue').notNull(),
    /** `mainnet` or `testnet`. */
    network: text('network').notNull(),
    markets: jsonb('markets').notNull(),
    /** `buy`, `sell` or both. */
    sides: text('sides').array().notNull(),
    /** In the quote currency (USDC on Hyperliquid): limit price × size of one order, and of all. */
    maxOrderNotional: numeric('max_order_notional', { precision: 38, scale: 18 }).notNull(),
    maxTotalNotional: numeric('max_total_notional', { precision: 38, scale: 18 }).notNull(),
    maxLeverage: integer('max_leverage').notNull(),
    /** Isolated margin unless this is set. */
    crossMargin: boolean('cross_margin').notNull().default(false),
    /** Stops and take profits on a position: its orders may only reduce it. */
    reduceOnly: boolean('reduce_only').notNull().default(false),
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
    check('trade_mandates_kind', sql`${t.kind} IN ('orders')`),
    check('trade_mandates_network', sql`${t.network} IN ('mainnet', 'testnet')`),
    check('trade_mandates_markets', sql`jsonb_typeof(${t.markets}) = 'array' AND jsonb_array_length(${t.markets}) > 0`),
    check(
      'trade_mandates_sides',
      sql`cardinality(${t.sides}) BETWEEN 1 AND 2 AND ${t.sides} <@ ARRAY['buy', 'sell']::text[]`,
    ),
    check('trade_mandates_notional', sql`${t.maxOrderNotional} > 0 AND ${t.maxTotalNotional} >= ${t.maxOrderNotional}`),
    check('trade_mandates_leverage', sql`${t.maxLeverage} BETWEEN 1 AND 100`),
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
    /** Lowercase address of the key. */
    address: text('address').notNull(),
    dek: text('dek').notNull(),
    secret: text('secret').notNull(),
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
    check('venue_keys_network', sql`${t.network} IN ('mainnet', 'testnet')`),
    check('venue_keys_state', sql`${t.state} IN ('active', 'replaced')`),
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
 * What the signer signed on venues (signer role only, written before the signature leaves it): how
 * much of each mandate is used, and the platform's caps per wallet per day and per minute. `notional`
 * counts only orders that open risk; reduce-only orders and cancels count zero.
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
      sql`${t.purpose} IN ('venue-order', 'venue-cancel', 'venue-agent', 'venue-withdraw', 'venue-deposit')`,
    ),
  ],
);
