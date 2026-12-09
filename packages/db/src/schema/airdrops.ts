import { sql } from 'drizzle-orm';
import {
  check,
  index,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { tenants } from './tenancy.ts';

/**
 * Airdrops (Fase 2, ADR 0037). The catalog (cards, their tasks, the timeline of updates) is GLOBAL,
 * the same for every workspace, written only through SECURITY DEFINER functions owned by
 * `defigents_curator` that answer the platform's own account. What a workspace does about a card
 * is its own (`airdrop_tracking`, forced RLS).
 */

export interface AirdropLinkRecord {
  label: string;
  url: string;
}

export interface AirdropDeadlineRecord {
  what: string;
  /** A day, `2026-12-31`. */
  date: string;
}

/** Task id → when it was last marked done (ISO instant). */
export type TasksDoneRecord = Record<string, string>;

const HTTPS = sql`'^https://'`;

export const airdropProjects = pgTable(
  'airdrop_projects',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    name: text('name').notNull(),
    ticker: text('ticker'),
    category: text('category').notNull(),
    status: text('status').notNull(),
    chains: text('chains')
      .array()
      .notNull()
      .default(sql`'{}'`),
    /** Funds raised, exact decimal (ADR 0003). */
    raisedUsd: numeric('raised_usd'),
    backers: text('backers')
      .array()
      .notNull()
      .default(sql`'{}'`),
    cost: text('cost'),
    /** Why it is worth farming, in a few lines. */
    why: text('why').notNull().default(''),
    links: jsonb('links').$type<AirdropLinkRecord[]>().notNull().default([]),
    deadlines: jsonb('deadlines').$type<AirdropDeadlineRecord[]>().notNull().default([]),
    /** The post the card comes from. */
    sourceUrl: text('source_url'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('airdrop_projects_name').on(sql`lower(${t.name})`),
    check('airdrop_projects_name_length', sql`length(${t.name}) BETWEEN 1 AND 80`),
    check('airdrop_projects_ticker', sql`length(${t.ticker}) BETWEEN 1 AND 20`),
    check(
      'airdrop_projects_category',
      sql`${t.category} IN ('perp_dex', 'dex_or_defi', 'testnet', 'quests', 'points_program', 'node', 'nft', 'wallet_or_app', 'other')`,
    ),
    check('airdrop_projects_status', sql`${t.status} IN ('farming', 'snapshot', 'claim', 'ended')`),
    check('airdrop_projects_cost', sql`${t.cost} IN ('free', 'low', 'medium', 'high')`),
    check('airdrop_projects_raised', sql`${t.raisedUsd} >= 0`),
    check('airdrop_projects_why', sql`length(${t.why}) <= 4000`),
    check('airdrop_projects_source', sql`${t.sourceUrl} ~ ${HTTPS} AND length(${t.sourceUrl}) <= 2048`),
  ],
);

/** What there is to do for a card, in order. */
export const airdropTasks = pgTable(
  'airdrop_tasks',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    projectId: uuid('project_id')
      .notNull()
      .references(() => airdropProjects.id, { onDelete: 'cascade' }),
    position: smallint('position').notNull(),
    title: text('title').notNull(),
    url: text('url'),
    /** `once`, or a task to do again every day or week. */
    repeat: text('repeat').notNull().default('once'),
  },
  (t) => [
    index('airdrop_tasks_project').on(t.projectId, t.position),
    check('airdrop_tasks_title', sql`length(${t.title}) BETWEEN 1 AND 200`),
    check('airdrop_tasks_url', sql`${t.url} ~ ${HTTPS} AND length(${t.url}) <= 2048`),
    check('airdrop_tasks_repeat', sql`${t.repeat} IN ('once', 'daily', 'weekly')`),
  ],
);

/** The timeline of a card: news about it, by hand now and from the channel later (A2). */
export const airdropUpdates = pgTable(
  'airdrop_updates',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    projectId: uuid('project_id')
      .notNull()
      .references(() => airdropProjects.id, { onDelete: 'cascade' }),
    postedAt: timestamp('posted_at', { withTimezone: true }).notNull(),
    text: text('text').notNull(),
    sourceUrl: text('source_url'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('airdrop_updates_project').on(t.projectId, t.postedAt),
    check('airdrop_updates_text', sql`length(${t.text}) BETWEEN 1 AND 4000`),
    check('airdrop_updates_source', sql`${t.sourceUrl} ~ ${HTTPS} AND length(${t.sourceUrl}) <= 2048`),
  ],
);

/** What a workspace does about a card: its state, the wallets used, the tasks done, the costs. */
export const airdropTracking = pgTable(
  'airdrop_tracking',
  {
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    projectId: uuid('project_id')
      .notNull()
      .references(() => airdropProjects.id, { onDelete: 'cascade' }),
    state: text('state').notNull(),
    /** Wallets of the workspace used for it. */
    walletIds: uuid('wallet_ids')
      .array()
      .notNull()
      .default(sql`'{}'`),
    tasksDone: jsonb('tasks_done').$type<TasksDoneRecord>().notNull().default({}),
    /** Spent on it so far (fees, deposits lost), exact decimal. */
    spentUsd: numeric('spent_usd'),
    notes: text('notes'),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.tenantId, t.projectId] }),
    check('airdrop_tracking_state', sql`${t.state} IN ('watching', 'farming', 'done', 'skipped')`),
    check('airdrop_tracking_spent', sql`${t.spentUsd} >= 0`),
    check('airdrop_tracking_notes', sql`length(${t.notes}) <= 2000`),
    check('airdrop_tracking_wallets', sql`cardinality(${t.walletIds}) <= 50`),
  ],
);
