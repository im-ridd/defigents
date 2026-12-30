import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  index,
  integer,
  numeric,
  pgTable,
  smallint,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { users } from './tenancy.ts';

/**
 * Who brings people to Swap gets a part of our fee (docs/piani/fase-swap-3.md, S-3e). An account book and nothing more:
 * the operator pays by hand. These tables belong to a USER: RLS filters them on `app.current_user_id()`, and whoever
 * invites never reads who came.
 */

/** Who has a link of their own, and where they want to be paid. */
export const swapReferrers = pgTable(
  'swap_referrers',
  {
    userId: uuid('user_id')
      .primaryKey()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** What the link carries: it says nothing of the person. */
    code: text('code').notNull().unique(),
    payoutAddress: text('payout_address').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check('swap_referrers_code', sql`${t.code} ~ '^[a-z2-9]{8}$'`),
    check('swap_referrers_address', sql`${t.payoutAddress} ~ '^[0-9A-Za-z]{32,44}$'`),
  ],
);

/** Who came through a link: once, for good. */
export const swapReferrals = pgTable(
  'swap_referrals',
  {
    userId: uuid('user_id')
      .primaryKey()
      .references(() => users.id, { onDelete: 'cascade' }),
    referrerId: uuid('referrer_id')
      .notNull()
      .references(() => swapReferrers.userId, { onDelete: 'cascade' }),
    linkedAt: timestamp('linked_at', { withTimezone: true }).notNull().defaultNow(),
    /** Of the first swap that was delivered: the twelve months start there. */
    firstSwapAt: timestamp('first_swap_at', { withTimezone: true }),
  },
  (t) => [
    index('swap_referrals_referrer_idx').on(t.referrerId),
    check('swap_referrals_not_self', sql`${t.userId} <> ${t.referrerId}`),
  ],
);

/** What each delivered swap gave: written once, with the share of that moment. */
export const swapReferralEarnings = pgTable(
  'swap_referral_earnings',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    /** Of `deposit_swaps`; no foreign key, or a workspace taken away would take what is owed with it. */
    swapId: uuid('swap_id').notNull().unique(),
    referrerId: uuid('referrer_id')
      .notNull()
      .references(() => swapReferrers.userId, { onDelete: 'cascade' }),
    /** Dollars that stayed with us. */
    keptUsd: numeric('kept_usd', { precision: 20, scale: 6 }).notNull(),
    shareBps: smallint('share_bps').notNull(),
    owedUsd: numeric('owed_usd', { precision: 20, scale: 6 })
      .notNull()
      .generatedAlwaysAs(sql`trunc(kept_usd * share_bps / 10000, 6)`),
    bookedAt: timestamp('booked_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('swap_referral_earnings_referrer_idx').on(t.referrerId, t.id.desc()),
    check('swap_referral_earnings_values', sql`${t.keptUsd} >= 0 AND ${t.shareBps} BETWEEN 0 AND 10000`),
  ],
);

/** What the operator paid by hand, as they wrote it down. */
export const swapReferralPayments = pgTable(
  'swap_referral_payments',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    referrerId: uuid('referrer_id')
      .notNull()
      .references(() => swapReferrers.userId, { onDelete: 'cascade' }),
    usd: numeric('usd', { precision: 20, scale: 6 }).notNull(),
    /** Where it went: the address may change later. */
    address: text('address').notNull(),
    transaction: text('transaction').notNull(),
    paidAt: timestamp('paid_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('swap_referral_payments_referrer_idx').on(t.referrerId, t.id.desc()),
    // Pressing twice records it once; one transaction may pay several people.
    unique('swap_referral_payments_once').on(t.referrerId, t.transaction),
    check('swap_referral_payments_values', sql`${t.usd} > 0 AND ${t.transaction} ~ '^[0-9A-Za-z]{32,100}$'`),
  ],
);

/** The part of our fee that goes to who invites: the newest row counts. Global. */
export const swapReferralShares = pgTable(
  'swap_referral_shares',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    shareBps: integer('share_bps').notNull(),
    chosenAt: timestamp('chosen_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [check('swap_referral_shares_range', sql`${t.shareBps} BETWEEN 0 AND 10000`)],
);
