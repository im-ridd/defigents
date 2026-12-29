import { sql } from 'drizzle-orm';
import {
  check,
  doublePrecision,
  index,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { users } from './tenancy.ts';

/**
 * Trade ideas (Agents 14, ADR 0064): every entry the app suggested and how it ended, taken or not. GLOBAL table,
 * written only by `app.open_trade_idea` and `app.follow_trade_idea`; what a person chose is kept apart.
 */
export const tradeIdeas = pgTable(
  'trade_ideas',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    signal: text('signal').notNull(),
    /** Under its Hyperliquid name. */
    coin: text('coin').notNull(),
    side: text('side').notNull(),
    /** When the candle that gave it closed; its close is the entry. */
    at: timestamp('at', { withTimezone: true }).notNull(),
    entry: numeric('entry').notNull(),
    stop: numeric('stop').notNull(),
    target: numeric('target'),
    /** When it is closed anyway. */
    until: timestamp('until', { withTimezone: true }),
    /** The stop follows the price at this many ranges. */
    trailing: doublePrecision('trailing'),
    /** What was around it when it came. */
    facts: jsonb('facts').notNull(),
    /** Up to which candle it was followed, and where its stop is. */
    progress: jsonb('progress').notNull(),
    /** Null while it is open. */
    ending: text('ending'),
    endedAt: timestamp('ended_at', { withTimezone: true }),
    exit: numeric('exit'),
    /** After costs, in units of what was risked. */
    result: doublePrecision('result'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('trade_ideas_signal_uq').on(t.signal, t.coin, t.at),
    // One open idea of a signal on a coin.
    uniqueIndex('trade_ideas_open_uq')
      .on(t.signal, t.coin)
      .where(sql`${t.ending} IS NULL`),
    index('trade_ideas_at_idx').on(t.at),
    check(
      'trade_ideas_plan',
      sql`${t.side} IN ('long', 'short') AND ${t.entry} > 0 AND ${t.stop} > 0 AND (${t.target} IS NULL OR ${t.target} > 0) AND (${t.stop} < ${t.entry}) = (${t.side} = 'long')`,
    ),
    check(
      'trade_ideas_ending',
      sql`(${t.ending} IS NULL) = (${t.endedAt} IS NULL) AND (${t.ending} IS NULL) = (${t.exit} IS NULL) AND (${t.ending} IS NULL) = (${t.result} IS NULL)`,
    ),
  ],
);

/**
 * What a person chose on an idea while it could still be traded. Data of the user (forced RLS), only ever added and
 * only while the idea is open: a choice made knowing the end would say nothing.
 */
export const tradeIdeaChoices = pgTable(
  'trade_idea_choices',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    ideaId: uuid('idea_id')
      .notNull()
      .references(() => tradeIdeas.id),
    choice: text('choice').notNull(),
    /** The price when it was made. */
    price: numeric('price').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ name: 'trade_idea_choices_pkey', columns: [t.userId, t.ideaId] }),
    check('trade_idea_choices_values', sql`${t.choice} IN ('take', 'pass') AND ${t.price} > 0`),
  ],
);
