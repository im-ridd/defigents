import { sql } from 'drizzle-orm';
import {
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
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { managedWallets } from './agents.ts';
import { users } from './tenancy.ts';

/**
 * Bots (ADR 0044, Agents 4-6): a strategy of the catalog running on one managed wallet and one
 * market, in paper or live. All tenant data with forced RLS: security lives in the hand-written
 * migration next to these tables.
 */

const amount = (name: string) => numeric(name, { precision: 38, scale: 18 });

/**
 * A bot: the strategy and its fixed version, the user's parameters (market, budget, risk, sides,
 * as `parseBotParams` checked them), paper or live, and its state. A managed wallet serves one live
 * bot at a time (ADR 0040): only a stopped one leaves it free. Paper bots move no funds: several may
 * run on a wallet side by side, up to the API's cap.
 */
export const bots = pgTable(
  'bots',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull(),
    walletId: uuid('managed_wallet_id').notNull(),
    strategy: text('strategy').notNull(),
    version: integer('version').notNull(),
    /** CAIP-19 of the venue's perp. */
    market: text('market').notNull(),
    params: jsonb('params').notNull(),
    /** `paper` (simulated fills on live prices) or `live` (Agents 4-7). */
    mode: text('mode').notNull(),
    /** `running`, `paused` (keeps its state, opens nothing) or `stopped` (for good). */
    status: text('status').notNull().default('running'),
    /** Why it was paused or stopped, in words. */
    reason: text('reason'),
    /**
     * A live bot stopped with the kill switch's "close the position" (Agents 4-7): the engine cancels
     * its orders and closes its position at the market. Otherwise its entries are cancelled and the
     * position stays with its exits.
     */
    closeOnStop: boolean('close_on_stop').notNull().default(false),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    stoppedAt: timestamp('stopped_at', { withTimezone: true }),
  },
  (t) => [
    foreignKey({
      name: 'bots_wallet_fk',
      columns: [t.tenantId, t.walletId],
      foreignColumns: [managedWallets.tenantId, managedWallets.id],
    }).onDelete('cascade'),
    unique('bots_tenant_id_key').on(t.tenantId, t.id),
    index('bots_tenant_idx').on(t.tenantId, t.walletId, t.createdAt),
    uniqueIndex('bots_wallet_live_idx')
      .on(t.walletId)
      .where(sql`${t.mode} = 'live' AND ${t.status} <> 'stopped'`),
    check('bots_mode', sql`${t.mode} IN ('paper', 'live')`),
    check('bots_status', sql`${t.status} IN ('running', 'paused', 'stopped')`),
    check('bots_stopped_at', sql`(${t.status} = 'stopped') = (${t.stoppedAt} IS NOT NULL)`),
    check('bots_version', sql`${t.version} > 0`),
  ],
);

/** What a bot remembers between two candles (its strategy's state and, in paper, its books): plain JSON. */
export const botState = pgTable(
  'bot_state',
  {
    botId: uuid('bot_id').primaryKey(),
    tenantId: uuid('tenant_id').notNull(),
    state: jsonb('state').notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: 'bot_state_bot_fk',
      columns: [t.tenantId, t.botId],
      foreignColumns: [bots.tenantId, bots.id],
    }).onDelete('cascade'),
    index('bot_state_tenant_idx').on(t.tenantId),
  ],
);

/** A position of the bot that closed, with its costs. Only added. */
export const botTrades = pgTable(
  'bot_trades',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull(),
    botId: uuid('bot_id').notNull(),
    side: text('side').notNull(),
    openedAt: timestamp('opened_at', { withTimezone: true }).notNull(),
    closedAt: timestamp('closed_at', { withTimezone: true }).notNull(),
    size: amount('size').notNull(),
    entryPrice: amount('entry_price').notNull(),
    exitPrice: amount('exit_price').notNull(),
    gross: amount('gross').notNull(),
    fees: amount('fees').notNull(),
    funding: amount('funding').notNull(),
    net: amount('net').notNull(),
    reason: text('reason').notNull(),
    /** The market phase when it opened. */
    phase: text('phase').notNull(),
  },
  (t) => [
    foreignKey({
      name: 'bot_trades_bot_fk',
      columns: [t.tenantId, t.botId],
      foreignColumns: [bots.tenantId, bots.id],
    }).onDelete('cascade'),
    index('bot_trades_bot_idx').on(t.tenantId, t.botId, t.closedAt),
    check('bot_trades_side', sql`${t.side} IN ('long', 'short')`),
    check('bot_trades_size', sql`${t.size} > 0`),
  ],
);

/** The bot's equity hour by hour (its curve): the budget plus its results, the position at the mark. */
export const botEquity = pgTable(
  'bot_equity',
  {
    tenantId: uuid('tenant_id').notNull(),
    botId: uuid('bot_id').notNull(),
    at: timestamp('at', { withTimezone: true }).notNull(),
    equity: amount('equity').notNull(),
  },
  (t) => [
    primaryKey({ name: 'bot_equity_pkey', columns: [t.botId, t.at] }),
    foreignKey({
      name: 'bot_equity_bot_fk',
      columns: [t.tenantId, t.botId],
      foreignColumns: [bots.tenantId, bots.id],
    }).onDelete('cascade'),
    index('bot_equity_tenant_idx').on(t.tenantId, t.botId, t.at),
  ],
);

/**
 * What a bot did and why (ADR 0042: every refusal stays recorded): started, a position opened or
 * closed, an entry held back by the strategy or refused by the risk engine, an order that did not
 * fill, a candle decided too late to act on, an error, its strategy's version retired. Only added.
 */
export const botEvents = pgTable(
  'bot_events',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull(),
    botId: uuid('bot_id').notNull(),
    kind: text('kind').notNull(),
    message: text('message').notNull(),
    details: jsonb('details').notNull().default({}),
    at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: 'bot_events_bot_fk',
      columns: [t.tenantId, t.botId],
      foreignColumns: [bots.tenantId, bots.id],
    }).onDelete('cascade'),
    index('bot_events_bot_idx').on(t.tenantId, t.botId, t.at),
    check(
      'bot_events_kind',
      sql`${t.kind} IN ('started', 'stopped', 'paused', 'resumed', 'renewed', 'placed', 'opened', 'closed', 'blocked', 'refused', 'unfilled', 'missed', 'error', 'retired')`,
    ),
  ],
);
