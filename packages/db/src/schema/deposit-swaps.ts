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
  smallint,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { tenants, users } from './tenancy.ts';

/**
 * The swaps opened with a deposit address (ADR 0056). A row is written once, with the service's whole answer, and
 * the app role can never change or remove it: whoever could change the address would steal the deposit.
 */
export const depositSwaps = pgTable(
  'deposit_swaps',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    provider: text('provider').notNull(),
    /** CAIP-19, and base units of each. */
    sellAsset: text('sell_asset').notNull(),
    buyAsset: text('buy_asset').notNull(),
    sellAmount: numeric('sell_amount', { precision: 78, scale: 0 }).notNull(),
    expectedBuy: numeric('expected_buy', { precision: 78, scale: 0 }).notNull(),
    minBuy: numeric('min_buy', { precision: 78, scale: 0 }).notNull(),
    appFeeBps: integer('app_fee_bps').notNull().default(0),
    /** As the service estimated them, from the deposit to the delivery. */
    seconds: integer('seconds'),
    recipient: text('recipient').notNull(),
    refundTo: text('refund_to').notNull(),
    depositAddress: text('deposit_address').notNull(),
    /** Until when the address may be shown. */
    depositBefore: timestamp('deposit_before', { withTimezone: true }).notNull(),
    /** The swap's name at the service, and its whole answer (signed, on NEAR Intents). */
    reference: text('reference').notNull(),
    proof: text('proof').notNull(),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('deposit_swaps_tenant_id_id').on(t.tenantId, t.id),
    index('deposit_swaps_recent_idx').on(t.tenantId, t.createdAt),
    check('deposit_swaps_amounts', sql`${t.sellAmount} > 0 AND ${t.minBuy} > 0 AND ${t.expectedBuy} >= ${t.minBuy}`),
    // Nobody pays a fee of ours before the legal opinion (ADR 0056, section 7): turning it on takes a migration.
    check('deposit_swaps_no_fee', sql`${t.appFeeBps} = 0`),
    check('deposit_swaps_pair', sql`${t.sellAsset} <> ${t.buyAsset}`),
  ],
);

/**
 * Where each swap stands, as its service tells it: apart from the swap, which never changes. Written with it, and
 * then by the worker alone.
 */
export const depositSwapProgress = pgTable(
  'deposit_swap_progress',
  {
    swapId: uuid('swap_id').primaryKey(),
    tenantId: uuid('tenant_id').notNull(),
    stage: text('stage').notNull().default('waiting'),
    /** Base units: of the coin sent, received and given back; of the coin bought, delivered. */
    received: numeric('received', { precision: 78, scale: 0 }),
    refunded: numeric('refunded', { precision: 78, scale: 0 }),
    delivered: numeric('delivered', { precision: 78, scale: 0 }),
    depositTx: text('deposit_tx'),
    payoutTx: text('payout_tx'),
    refundTx: text('refund_tx'),
    /** Why it did not go through. */
    trouble: text('trouble'),
    /** When the deposit was first seen. */
    seenAt: timestamp('seen_at', { withTimezone: true }),
    changedAt: timestamp('changed_at', { withTimezone: true }).notNull().defaultNow(),
    /** When the service last answered; null when it never did. */
    readAt: timestamp('read_at', { withTimezone: true }),
    /** When to ask it again; null when there is nothing left to follow. */
    nextLookAt: timestamp('next_look_at', { withTimezone: true }).defaultNow(),
  },
  (t) => [
    foreignKey({
      name: 'deposit_swap_progress_swap_fk',
      columns: [t.tenantId, t.swapId],
      foreignColumns: [depositSwaps.tenantId, depositSwaps.id],
    }).onDelete('cascade'),
    index('deposit_swap_progress_due_idx')
      .on(t.nextLookAt)
      .where(sql`${t.nextLookAt} IS NOT NULL`),
    check(
      'deposit_swap_progress_stage',
      sql`${t.stage} IN ('waiting', 'incomplete', 'received', 'swapping', 'refunding', 'delivered', 'refunded', 'failed', 'expired')`,
    ),
  ],
);

/**
 * What stays with us of a swap, as the operator chose it: the newest row counts, and the others say what it was
 * before. Global. Until a legal opinion it only changes what the page shows (ADR 0056, section 7).
 */
export const swapFeeChoices = pgTable(
  'swap_fee_choices',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    keepBps: integer('keep_bps').notNull(),
    chosenAt: timestamp('chosen_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [check('swap_fee_choices_range', sql`${t.keepBps} BETWEEN 0 AND 1000`)],
);

/**
 * Which services and routes the platform may choose from: the newest row of each counts, and one without a row
 * is on (ADR 0063). Global. A swap already opened is followed to its end either way.
 */
export const swapProviderChoices = pgTable(
  'swap_provider_choices',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    provider: text('provider').notNull(),
    enabled: boolean('enabled').notNull(),
    chosenAt: timestamp('chosen_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check('swap_provider_choices_provider', sql`${t.provider} ~ '^[a-z0-9-]{1,64}$'`),
    index('swap_provider_choices_newest_idx').on(t.provider, t.id.desc()),
  ],
);

/**
 * Every coin the services swap (docs/piani/fase-swap-4.md), read from their lists once a day. Global. A coin no
 * service lists any more stays, offered by none: a swap already made still shows it.
 */
export const swapCoins = pgTable(
  'swap_coins',
  {
    /** CAIP-19. */
    asset: text('asset').primaryKey(),
    symbol: text('symbol').notNull(),
    /** Written once: amounts are shown and typed with them. */
    decimals: smallint('decimals').notNull(),
    network: text('network').notNull(),
    logoUrl: text('logo_url'),
    /** What each service calls it. */
    names: jsonb('names').$type<Record<string, string>>().notNull(),
    offeredBy: text('offered_by').array().notNull(),
    /** Those of them that take it at a deposit address: elsewhere it can only be received. */
    takenBy: text('taken_by').array().notNull().default([]),
    /** Whether one of them vouches for the token: anybody can make one with the name of another. */
    verified: boolean('verified').notNull().default(true),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check(
      'swap_coins_values',
      sql`length(${t.asset}) BETWEEN 3 AND 200 AND length(${t.symbol}) BETWEEN 1 AND 20
          AND ${t.decimals} BETWEEN 0 AND 36 AND length(${t.network}) BETWEEN 1 AND 40
          AND (${t.logoUrl} IS NULL OR (${t.logoUrl} LIKE 'https://%' AND length(${t.logoUrl}) <= 500))
          AND jsonb_typeof(${t.names}) = 'object'`,
    ),
  ],
);
