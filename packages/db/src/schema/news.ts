import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  customType,
  foreignKey,
  index,
  integer,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

/**
 * News from public Telegram channels (ADR 0066). GLOBAL, the same for every workspace, and public
 * text only: the app role reads, the worker writes through functions owned by `defigents_curator`.
 */

const bytea = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => 'bytea' });

const HTTPS = sql`'^https://'`;

/** The channels read, e.g. `telegram:cointelegraph`. */
export const newsSources = pgTable(
  'news_sources',
  {
    source: text('source').primaryKey(),
    title: text('title').notNull(),
    enabled: boolean('enabled').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    /** Taken away by the operator: no longer read nor shown, while its posts stay. */
    removedAt: timestamp('removed_at', { withTimezone: true }),
  },
  (t) => [
    // Telegram does not tell capitals apart: one channel, one row.
    uniqueIndex('news_sources_name').on(sql`lower(${t.source})`),
    check(
      'news_sources_values',
      sql`${t.source} ~ '^telegram:[A-Za-z0-9_]{5,32}$' AND length(${t.title}) BETWEEN 1 AND 80`,
    ),
  ],
);

/** A fact in the news, told by one or more posts. */
export const newsStories = pgTable(
  'news_stories',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    title: text('title').notNull(),
    summary: text('summary').notNull(),
    topic: text('topic').notNull(),
    /** `crypto`, or `world` for a fact of the greatest importance outside crypto. */
    reach: text('reach').notNull(),
    importance: smallint('importance').notNull(),
    /** Tickers of the coins named. */
    coins: text('coins').array().notNull(),
    firstPostedAt: timestamp('first_posted_at', { withTimezone: true }).notNull(),
    lastPostedAt: timestamp('last_posted_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('news_stories_last_posted').on(t.lastPostedAt),
    check(
      'news_stories_values',
      sql`length(${t.title}) BETWEEN 1 AND 200 AND length(${t.summary}) <= 1000 AND ${t.importance} BETWEEN 1 AND 3
          AND ${t.reach} IN ('crypto', 'world') AND cardinality(${t.coins}) <= 40
          AND ${t.topic} IN ('market', 'regulation', 'security', 'projects', 'economy')`,
    ),
  ],
);

/** The posts of the channels, each with what became of it. */
export const newsPosts = pgTable(
  'news_posts',
  {
    source: text('source')
      .notNull()
      .references(() => newsSources.source),
    postId: integer('post_id').notNull(),
    postedAt: timestamp('posted_at', { withTimezone: true }).notNull(),
    text: text('text').notNull(),
    url: text('url').notNull(),
    /** On Telegram's servers, where it does not last. */
    imageUrl: text('image_url'),
    /** `pending` until read, `kept` in a story, `left_out` with its reason, `failed` after too many attempts. */
    state: text('state').notNull().default('pending'),
    /** Why it was left out. */
    reason: text('reason'),
    storyId: uuid('story_id').references(() => newsStories.id, { onDelete: 'set null' }),
    /** Whether the language model read it: they are counted against its daily budget. */
    byModel: boolean('by_model').notNull().default(false),
    attempts: smallint('attempts').notNull().default(0),
    lastError: text('last_error'),
    readAt: timestamp('read_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.source, t.postId] }),
    index('news_posts_state').on(t.state, t.postedAt),
    index('news_posts_story').on(t.storyId),
    check('news_posts_state', sql`${t.state} IN ('pending', 'kept', 'left_out', 'failed')`),
    check(
      'news_posts_reason',
      sql`(${t.state} = 'left_out') = (${t.reason} IS NOT NULL) AND length(${t.reason}) <= 40`,
    ),
    check('news_posts_text', sql`length(${t.text}) <= 8000`),
    check(
      'news_posts_links',
      sql`${t.url} ~ ${HTTPS} AND length(${t.url}) <= 2048 AND ${t.imageUrl} ~ ${HTTPS} AND length(${t.imageUrl}) <= 2048`,
    ),
  ],
);

/**
 * Our copies of the pictures of the kept posts, for a month: Telegram's addresses expire. A row
 * without bytes is a picture that cannot be used, so it is not asked for again.
 */
export const newsImages = pgTable(
  'news_images',
  {
    source: text('source').notNull(),
    postId: integer('post_id').notNull(),
    mime: text('mime'),
    bytes: bytea('bytes'),
    storedAt: timestamp('stored_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.source, t.postId] }),
    foreignKey({ columns: [t.source, t.postId], foreignColumns: [newsPosts.source, newsPosts.postId] }).onDelete(
      'cascade',
    ),
    check('news_images_mime', sql`${t.mime} IN ('image/png', 'image/jpeg', 'image/webp')`),
    check('news_images_bytes', sql`(${t.mime} IS NULL) = (${t.bytes} IS NULL)`),
    check('news_images_size', sql`octet_length(${t.bytes}) BETWEEN 1 AND 524288`),
  ],
);
