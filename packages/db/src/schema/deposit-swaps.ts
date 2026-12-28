import { sql } from 'drizzle-orm';
import { check, index, integer, numeric, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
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
    index('deposit_swaps_recent_idx').on(t.tenantId, t.createdAt),
    check('deposit_swaps_amounts', sql`${t.sellAmount} > 0 AND ${t.minBuy} > 0 AND ${t.expectedBuy} >= ${t.minBuy}`),
    // Nobody pays a fee of ours before the legal opinion (ADR 0056, section 7): turning it on takes a migration.
    check('deposit_swaps_no_fee', sql`${t.appFeeBps} = 0`),
    check('deposit_swaps_pair', sql`${t.sellAsset} <> ${t.buyAsset}`),
  ],
);
