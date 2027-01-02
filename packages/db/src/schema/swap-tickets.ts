import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  index,
  integer,
  numeric,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { tenants } from './tenancy.ts';

/**
 * The one phrase behind the deposit addresses of ours, sealed with the platform key (ADR 0063). A single row that only
 * the signer's role reaches; `last_index` is the number of the last account given to a swap (0 is the gas wallet).
 */
export const swapDepositPhrase = pgTable(
  'swap_deposit_phrase',
  {
    id: boolean('id').primaryKey().default(true),
    dek: text('dek').notNull(),
    secret: text('secret').notNull(),
    lastIndex: integer('last_index').notNull().default(0),
    confirmedAt: timestamp('confirmed_at', { withTimezone: true }),
    pausedAt: timestamp('paused_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [check('swap_deposit_phrase_single_row', sql`${t.id}`)],
);

/**
 * What was agreed for each swap through an address of ours: written once by the signer, which holds every
 * transaction against it. No role can change a row, and the app's own sees none.
 */
export const swapTickets = pgTable(
  'swap_tickets',
  {
    id: uuid('id').primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    keyIndex: integer('key_index').notNull(),
    /** CAIP-2, and CAIP-19 with base units of each coin. */
    chain: text('chain').notNull(),
    sellAsset: text('sell_asset').notNull(),
    buyAsset: text('buy_asset').notNull(),
    sellAmount: numeric('sell_amount', { precision: 78, scale: 0 }).notNull(),
    minBuy: numeric('min_buy', { precision: 78, scale: 0 }).notNull(),
    recipient: text('recipient').notNull(),
    refundTo: text('refund_to').notNull(),
    feeBps: integer('fee_bps').notNull(),
    feeTo: text('fee_to'),
    /** The gas that goes back to the gas wallet in a transaction of its own; zero when it leaves with the fee. */
    repayBps: integer('repay_bps').notNull().default(0),
    depositAddress: text('deposit_address').notNull(),
    /** Dollars when it was opened. */
    value: numeric('value', { precision: 38, scale: 18 }).notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('swap_tickets_key').on(t.keyIndex),
    check(
      'swap_tickets_amounts',
      sql`${t.keyIndex} > 0 AND ${t.sellAmount} > 0 AND ${t.minBuy} > 0 AND ${t.value} > 0`,
    ),
    check('swap_tickets_pair', sql`${t.sellAsset} <> ${t.buyAsset}`),
    // Without `repay_bps` the gas we put forward leaves as a fee too: which is which is in `deposit_swap_runs`.
    check('swap_tickets_fee', sql`${t.feeBps} BETWEEN 0 AND 1000 AND (${t.feeBps} > 0) = (${t.feeTo} IS NOT NULL)`),
    check('swap_tickets_repay', sql`${t.repayBps} >= 0 AND ${t.feeBps} + ${t.repayBps} <= 1000`),
  ],
);

/** What the signer signed for each ticket, written before it leaves: what the caps count. */
export const swapTicketSignatures = pgTable(
  'swap_ticket_signatures',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    ticketId: uuid('ticket_id')
      .notNull()
      .references(() => swapTickets.id, { onDelete: 'cascade' }),
    purpose: text('purpose').notNull(),
    amount: numeric('amount', { precision: 78, scale: 0 }).notNull(),
    /** Dollars it may take from the gas wallet. */
    gasValue: numeric('gas_value', { precision: 38, scale: 18 }).notNull().default('0'),
    /** Signatures of an address with the same slot exclude each other on the chain. */
    slot: text('slot').notNull(),
    hash: text('hash').notNull(),
    signedAt: timestamp('signed_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('swap_ticket_signatures_ticket_idx').on(t.ticketId),
    index('swap_ticket_signatures_recent_idx').on(t.signedAt),
    check(
      'swap_ticket_signatures_purpose',
      sql`${t.purpose} IN ('swap', 'approve', 'deliver', 'refund', 'fee', 'repay', 'gas', 'fund', 'sweep', 'account')`,
    ),
  ],
);
