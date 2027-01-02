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
  smallint,
  text,
  timestamp,
  unique,
  uniqueIndex,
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
    /** The link it came through, when that link counted at the opening. */
    referralCode: text('referral_code'),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('deposit_swaps_tenant_id_id').on(t.tenantId, t.id),
    index('deposit_swaps_recent_idx').on(t.tenantId, t.createdAt),
    index('deposit_swaps_referral_idx')
      .on(t.referralCode)
      .where(sql`${t.referralCode} IS NOT NULL`),
    check('deposit_swaps_amounts', sql`${t.sellAmount} > 0 AND ${t.minBuy} > 0 AND ${t.expectedBuy} >= ${t.minBuy}`),
    // Only the platform's own account opens swaps before the legal opinion, so it is the only one that pays one.
    check('deposit_swaps_fee', sql`${t.appFeeBps} BETWEEN 0 AND 1000`),
    check('deposit_swaps_referral', sql`${t.referralCode} ~ '^[a-z2-9]{8}$'`),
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
 * What the engine needs to carry on a swap through an address of ours (ADR 0063); a swap of a service has none.
 * What was agreed is in `deposit_swaps`, and in the signer's ticket, which is the one that counts.
 */
export const depositSwapRuns = pgTable(
  'deposit_swap_runs',
  {
    swapId: uuid('swap_id').primaryKey(),
    tenantId: uuid('tenant_id').notNull(),
    /** After this it is no longer swapped, and what arrives goes back. */
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    /** After this nobody looks at the address any more. */
    watchUntil: timestamp('watch_until', { withTimezone: true }).notNull(),
    /** Since when no route gives the minimum. */
    missedAt: timestamp('missed_at', { withTimezone: true }),
    /** Base units left there because sending them costs more than they are worth. */
    ignored: numeric('ignored', { precision: 78, scale: 0 }).notNull().default('0'),
    /** Base units of the coin sent that stay out of the swap and come to us: the gas we put forward, and our fee. */
    gasKept: numeric('gas_kept', { precision: 78, scale: 0 }).notNull().default('0'),
    feeKept: numeric('fee_kept', { precision: 78, scale: 0 }).notNull().default('0'),
    /** Where they go: the wallet that pays the gas. */
    keptTo: text('kept_to'),
    /** Where our fee goes instead, in a transaction of its own: the operator's wallet. Null when it leaves with the gas. */
    feeTo: text('fee_to'),
    /** The deposit comes from the wallet that pays the gas, and what it buys goes back there. */
    fromGasWallet: boolean('from_gas_wallet').notNull().default(false),
    /** When to move it on; null when there is nothing left to do. */
    nextStepAt: timestamp('next_step_at', { withTimezone: true }).defaultNow(),
  },
  (t) => [
    foreignKey({
      name: 'deposit_swap_runs_swap_fk',
      columns: [t.tenantId, t.swapId],
      foreignColumns: [depositSwaps.tenantId, depositSwaps.id],
    }).onDelete('cascade'),
    index('deposit_swap_runs_due_idx')
      .on(t.nextStepAt)
      .where(sql`${t.nextStepAt} IS NOT NULL`),
    check('deposit_swap_runs_times', sql`${t.watchUntil} >= ${t.expiresAt} AND ${t.ignored} >= 0`),
    check('deposit_swap_runs_fee', sql`${t.feeKept} >= 0 AND (${t.feeTo} IS NULL OR ${t.feeKept} > 0)`),
    check(
      'deposit_swap_runs_kept',
      sql`${t.gasKept} >= 0 AND (${t.gasKept} + ${t.feeKept} > 0) = (${t.keptTo} IS NOT NULL)`,
    ),
  ],
);

/** The transactions signed for those swaps, written down before they are sent. Never removed. */
export const depositSwapTransactions = pgTable(
  'deposit_swap_transactions',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    tenantId: uuid('tenant_id').notNull(),
    swapId: uuid('swap_id').notNull(),
    purpose: text('purpose').notNull(),
    /** The route of a swap. */
    provider: text('provider'),
    /** Base units of what it moves, and of the network's coin for its cost. */
    amount: numeric('amount', { precision: 78, scale: 0 }).notNull(),
    fee: numeric('fee', { precision: 78, scale: 0 }).notNull(),
    /** What the network really took, read from the chain once it is over; `fee` is what was expected. */
    paid: numeric('paid', { precision: 78, scale: 0 }),
    /** Dollars, at the price of those minutes: of the cost, and of what goes to or comes from the gas wallet. */
    paidUsd: numeric('paid_usd', { precision: 30, scale: 12 }),
    amountUsd: numeric('amount_usd', { precision: 30, scale: 12 }),
    /** What whoever is paid held just before, in base units of what they are paid. */
    beforeUnits: numeric('before_units', { precision: 78, scale: 0 }),
    hash: text('hash').notNull(),
    /** The very bytes, to send again: the network never takes them twice. */
    signed: text('signed').notNull(),
    status: text('status').notNull().default('pending'),
    sentAt: timestamp('sent_at', { withTimezone: true }).notNull(),
    endedAt: timestamp('ended_at', { withTimezone: true }),
  },
  (t) => [
    foreignKey({
      name: 'deposit_swap_transactions_swap_fk',
      columns: [t.tenantId, t.swapId],
      foreignColumns: [depositSwaps.tenantId, depositSwaps.id],
    }).onDelete('cascade'),
    index('deposit_swap_transactions_swap_idx').on(t.swapId),
    // One at a time: whoever loses the race has sent nothing.
    uniqueIndex('deposit_swap_transactions_pending')
      .on(t.swapId)
      .where(sql`${t.status} = 'pending'`),
    check(
      'deposit_swap_transactions_purpose',
      sql`${t.purpose} IN ('fund', 'account', 'gas', 'approve', 'swap', 'deliver', 'fee', 'repay', 'refund', 'sweep')`,
    ),
    check(
      'deposit_swap_transactions_status',
      sql`${t.status} IN ('pending', 'confirmed', 'failed', 'dropped') AND (${t.status} = 'pending') = (${t.endedAt} IS NULL)`,
    ),
    // Only what reached the chain cost something.
    check(
      'deposit_swap_transactions_paid',
      sql`${t.paid} IS NULL OR (${t.paid} >= 0 AND ${t.status} IN ('confirmed', 'failed'))`,
    ),
  ],
);

/**
 * Why a swap through an address of ours had to wait, for the operator to read: a line for each step and reason, with how
 * many times and when. Nothing depends on it.
 */
export const depositSwapHitches = pgTable(
  'deposit_swap_hitches',
  {
    tenantId: uuid('tenant_id').notNull(),
    swapId: uuid('swap_id').notNull(),
    step: text('step').notNull(),
    reason: text('reason').notNull(),
    /** As it was told the last time. */
    message: text('message').notNull(),
    times: integer('times').notNull().default(1),
    firstAt: timestamp('first_at', { withTimezone: true }).notNull(),
    lastAt: timestamp('last_at', { withTimezone: true }).notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.swapId, t.step, t.reason] }),
    foreignKey({
      name: 'deposit_swap_hitches_swap_fk',
      columns: [t.tenantId, t.swapId],
      foreignColumns: [depositSwaps.tenantId, depositSwaps.id],
    }).onDelete('cascade'),
  ],
);

/**
 * What stays with us of a swap, as the operator chose it: the newest row counts, and the others say what it was
 * before. Global. Nothing is charged until there is an account for the services to send it to.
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
 * The operator's own wallets, where our fee goes (ADR 0063): an EVM address in lower case, also for the services, and
 * one of Solana. The newest of each counts. Global.
 */
export const swapFeeAccounts = pgTable(
  'swap_fee_accounts',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    address: text('address').notNull(),
    chosenAt: timestamp('chosen_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check(
      'swap_fee_accounts_address',
      sql`(${t.address} ~ '^0x[0-9a-f]{40}$' AND ${t.address} !~ '^0x0{40}$')
          OR ${t.address} ~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$' OR ${t.address} ~ '^thor1[02-9ac-hj-np-z]{38}$'`,
    ),
  ],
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
