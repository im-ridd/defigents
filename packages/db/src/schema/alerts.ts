import { sql } from 'drizzle-orm';
import { check, index, integer, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { users } from './tenancy.ts';

/**
 * Alerts on Telegram (ADR 0043). These tables belong to a USER: RLS filters them on
 * `app.current_user_id()`. Linking a chat, raising and delivering alerts go through SECURITY DEFINER
 * functions owned by `defigents_notifier` (security migration); the app role never reads the queue.
 */

/** The chat a user receives alerts in: one per user, and a chat belongs to one user. */
export const telegramLinks = pgTable(
  'telegram_links',
  {
    userId: uuid('user_id')
      .primaryKey()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** Telegram's chat id, an integer kept as text. */
    chatId: text('chat_id').notNull(),
    /** The user's public Telegram handle at the time of linking, when they have one. */
    username: text('username'),
    /** Categories the user switched off (`agents`, `swap`, `paper`, `ideas`, `operator`). */
    muted: text('muted')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    linkedAt: timestamp('linked_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('telegram_links_chat_idx').on(t.chatId),
    check('telegram_links_chat', sql`${t.chatId} ~ '^-?[0-9]{1,20}$'`),
    check('telegram_links_muted', sql`${t.muted} <@ ARRAY['agents', 'swap', 'paper', 'ideas', 'operator']::text[]`),
  ],
);

/** One-time codes that link a chat (`/start <code>`); only the SHA-256 of the code is stored. */
export const telegramLinkCodes = pgTable(
  'telegram_link_codes',
  {
    codeHash: text('code_hash').primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  },
  (t) => [index('telegram_link_codes_user_idx').on(t.userId)],
);

/**
 * The queue of alerts to deliver (outbox): one row per recipient, written in the same transaction
 * as the fact it tells. `pending` until sent, given up after a few attempts or a day.
 */
export const alerts = pgTable(
  'alerts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** The alert's kind (`agents.transfer.finished`...), its category is the first segment. */
    kind: text('kind').notNull(),
    category: text('category').notNull(),
    /** The same fact is told once per cooldown. */
    dedupKey: text('dedup_key').notNull(),
    /** The facts the message is written from: names and amounts, never addresses or keys. */
    data: jsonb('data').notNull(),
    status: text('status').notNull().default('pending'),
    attempts: integer('attempts').notNull().default(0),
    lastError: text('last_error'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true }).notNull().defaultNow(),
    sentAt: timestamp('sent_at', { withTimezone: true }),
  },
  (t) => [
    index('alerts_due_idx')
      .on(t.nextAttemptAt)
      .where(sql`${t.status} = 'pending'`),
    index('alerts_dedup_idx').on(t.userId, t.dedupKey, t.createdAt),
    check('alerts_status', sql`${t.status} IN ('pending', 'sent', 'failed')`),
    check('alerts_category', sql`${t.category} IN ('agents', 'swap', 'paper', 'ideas', 'operator')`),
  ],
);
