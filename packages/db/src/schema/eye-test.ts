import { sql } from 'drizzle-orm';
import {
  check,
  customType,
  doublePrecision,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { users } from './tenancy.ts';

/** The Eye test (ADR 0061): decisions on past charts whose coin and date stay hidden until the last question. */

/** Compressed candles. */
const bytea = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => 'bytea' });

/** The tests, as written in tools/eye-test. GLOBAL table, written only by `app.save_eye_test_deck` and never changed. */
export const eyeTestDecks = pgTable('eye_test_decks', {
  id: text('id').primaryKey(),
  definition: jsonb('definition').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

/** Their questions, each with the only candles it needs. GLOBAL table, written with its deck. */
export const eyeTestQuestions = pgTable(
  'eye_test_questions',
  {
    deckId: text('deck_id')
      .notNull()
      .references(() => eyeTestDecks.id),
    /** From 0, in the order they are asked. */
    number: integer('number').notNull(),
    coin: text('coin').notNull(),
    startsAt: timestamp('starts_at', { withTimezone: true }).notNull(),
    /** What made it a question: a sharp move, a breakout... */
    rule: text('rule').notNull(),
    /** Fraction of the price a market order pays on each side. */
    marketCost: doublePrecision('market_cost').notNull(),
    /** JSON of `packBars`, gzipped. */
    bars: bytea('bars').notNull(),
  },
  (t) => [primaryKey({ name: 'eye_test_questions_pkey', columns: [t.deckId, t.number] })],
);

/**
 * What a person did in a deck, in order: time let by, or an answer. Data of the user, not of a workspace (forced RLS),
 * only ever added: an answer cannot be changed once its outcome is seen.
 */
export const eyeTestEntries = pgTable(
  'eye_test_entries',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    deckId: text('deck_id')
      .notNull()
      .references(() => eyeTestDecks.id),
    /** From 0, without gaps: two devices that write at once find the same one, and the second is refused. */
    position: integer('position').notNull(),
    question: integer('question').notNull(),
    waitedMinutes: integer('waited_minutes'),
    /** The order (null for a pass), the reasons, the note and the levels drawn. */
    answer: jsonb('answer'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ name: 'eye_test_entries_pkey', columns: [t.userId, t.deckId, t.position] }),
    uniqueIndex('eye_test_entries_answer_uq')
      .on(t.userId, t.deckId, t.question)
      .where(sql`${t.answer} IS NOT NULL`),
    check('eye_test_entries_order', sql`${t.position} >= 0 AND ${t.question} >= 0`),
    check('eye_test_entries_kind', sql`(${t.waitedMinutes} IS NULL) <> (${t.answer} IS NULL)`),
    check('eye_test_entries_waited', sql`${t.waitedMinutes} > 0`),
  ],
);
