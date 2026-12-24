import { sql } from 'drizzle-orm';
import {
  check,
  customType,
  date,
  foreignKey,
  index,
  boolean,
  integer,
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
import { wallets } from './portfolio.ts';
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
  /** What the link is (A8); missing on links saved before. */
  kind?: string;
}

/** A fact about the project with its source (A8). */
export interface AirdropKeyFactRecord {
  label: string;
  value: string;
  sourceUrl: string | null;
  /** A day, `2026-12-31`. */
  asOf: string | null;
}

/** Raw bytes (a logo). */
const bytea = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => 'bytea' });

export interface AirdropDeadlineRecord {
  what: string;
  /** A day, `2026-12-31`. */
  date: string;
}

/** Our referral for a card (A9): the link, its code and what it gives the user. */
export interface AirdropReferralRecord {
  url: string;
  code: string | null;
  benefit: string | null;
}

/**
 * An account the workspace has on a project (A9): a wallet the protocol made for it, a deposit
 * address, a user id. Public identifiers only, never keys.
 */
export interface AirdropAccountRecord {
  label: string;
  address: string;
}

/** Task id → when it was last marked done (ISO instant). */
export type TasksDoneRecord = Record<string, string>;

const HTTPS = sql`'^https://'`;
/** DefiLlama and CoinGecko ids (`PROVIDER_ID` of core). */
const PROVIDER_ID = sql`'^[a-z0-9][a-z0-9.-]{0,99}$'`;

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
    /** The project's DefiLlama id for its facts (A3); null to look it up by name. */
    defillamaSlug: text('defillama_slug'),
    /** Its token's CoinGecko id when DefiLlama does not know it. */
    coingeckoId: text('coingecko_id'),
    /**
     * The project's contracts and programs (A4): EVM addresses in lower case, Solana programs. The
     * wallets' transactions that call them are the workspace's activity on it.
     */
    contracts: text('contracts')
      .array()
      .notNull()
      .default(sql`'{}'`),
    /** The venue whose trading counts for it (A5): its fills and equity are read by address. */
    venue: text('venue'),
    /** What the project is, in one line (A8). */
    tagline: text('tagline'),
    /** How much it is worth it, in our judgement (A8). */
    priority: text('priority'),
    risks: text('risks')
      .array()
      .notNull()
      .default(sql`'{}'`),
    /** What farming it asks besides time and money: wallet, email, X, KYC… (A8). */
    requirements: text('requirements')
      .array()
      .notNull()
      .default(sql`'{}'`),
    capital: text('capital'),
    timeNeeded: text('time_needed'),
    keyFacts: jsonb('key_facts').$type<AirdropKeyFactRecord[]>().notNull().default([]),
    /** The day the card was last checked against its sources. */
    reviewedAt: date('reviewed_at', { mode: 'string' }),
    /** The points program read by address for it (A10): the worker reads the wallets' points. */
    pointsSource: text('points_source'),
    /** Our referral (A9): the page shows it as the way to join. */
    referral: jsonb('referral').$type<AirdropReferralRecord>(),
    /** False for a draft, seen only by the curator. Cards saved before A8 are published. */
    published: boolean('published').notNull().default(true),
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
    check('airdrop_projects_defillama', sql`${t.defillamaSlug} ~ ${PROVIDER_ID}`),
    check('airdrop_projects_coingecko', sql`${t.coingeckoId} ~ ${PROVIDER_ID}`),
    check('airdrop_projects_contracts', sql`cardinality(${t.contracts}) <= 20`),
    check('airdrop_projects_venue', sql`${t.venue} IN ('pacifica')`),
    check('airdrop_projects_points_source', sql`${t.pointsSource} IN ('imperial')`),
    check('airdrop_projects_tagline', sql`length(${t.tagline}) BETWEEN 1 AND 140`),
    check('airdrop_projects_priority', sql`${t.priority} IN ('high', 'medium', 'watch')`),
    check('airdrop_projects_risks', sql`cardinality(${t.risks}) <= 10`),
    check(
      'airdrop_projects_requirements',
      sql`${t.requirements} <@ ARRAY['wallet', 'email', 'x', 'discord', 'telegram', 'kyc', 'phone', 'invite_code']::text[]`,
    ),
    check('airdrop_projects_capital', sql`length(${t.capital}) BETWEEN 1 AND 80`),
    check('airdrop_projects_time', sql`length(${t.timeNeeded}) BETWEEN 1 AND 80`),
    check('airdrop_projects_key_facts', sql`jsonb_array_length(${t.keyFacts}) <= 20`),
    check(
      'airdrop_projects_referral',
      sql`jsonb_typeof(${t.referral}) = 'object' AND ${t.referral}->>'url' ~ ${HTTPS} AND length(${t.referral}->>'url') <= 2048`,
    ),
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
    /** How it is done: on chain, on the project's site, on social media… (A8). */
    kind: text('kind').notNull().default('other'),
    /** The volume a trading task takes, how often, until when, and whether a points plan can make it (Agents 6-2). */
    trading: jsonb('trading'),
  },
  (t) => [
    index('airdrop_tasks_project').on(t.projectId, t.position),
    check('airdrop_tasks_title', sql`length(${t.title}) BETWEEN 1 AND 200`),
    check('airdrop_tasks_url', sql`${t.url} ~ ${HTTPS} AND length(${t.url}) <= 2048`),
    check('airdrop_tasks_repeat', sql`${t.repeat} IN ('once', 'daily', 'weekly')`),
    check(
      'airdrop_tasks_kind',
      sql`${t.kind} IN ('onchain', 'account', 'social', 'quest', 'testnet', 'node', 'deposit', 'trading', 'referral', 'other')`,
    ),
    check(
      'airdrop_tasks_trading',
      sql`${t.trading} IS NULL OR (${t.kind} = 'trading' AND jsonb_typeof(${t.trading}) = 'object')`,
    ),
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
    /** Points earned, typed by hand (A5): no venue publishes them. Exact decimal. */
    points: numeric('points'),
    /** Its accounts on the project that are not wallets of the workspace (A9). */
    accounts: jsonb('accounts').$type<AirdropAccountRecord[]>().notNull().default([]),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.tenantId, t.projectId] }),
    check('airdrop_tracking_accounts', sql`jsonb_array_length(${t.accounts}) <= 10`),
    check('airdrop_tracking_state', sql`${t.state} IN ('watching', 'farming', 'done', 'skipped')`),
    check('airdrop_tracking_spent', sql`${t.spentUsd} >= 0`),
    check('airdrop_tracking_points', sql`${t.points} >= 0`),
    check('airdrop_tracking_notes', sql`length(${t.notes}) <= 2000`),
    check('airdrop_tracking_wallets', sql`cardinality(${t.walletIds}) <= 50`),
  ],
);

/**
 * Posts of the curated channels (A2): kept once read, so that a post is never read twice and the
 * cards can link to them. `manual` posts are texts the curator pasted. Public text only.
 */
export const airdropPosts = pgTable(
  'airdrop_posts',
  {
    source: text('source').notNull(),
    postId: integer('post_id').notNull(),
    postedAt: timestamp('posted_at', { withTimezone: true }).notNull(),
    text: text('text').notNull(),
    url: text('url'),
    replyTo: integer('reply_to'),
    /** `pending` until the model reads it, `read`, `failed` after too many attempts, `skipped` (no text). */
    state: text('state').notNull(),
    attempts: smallint('attempts').notNull().default(0),
    lastError: text('last_error'),
    kind: text('kind'),
    summary: text('summary'),
    readAt: timestamp('read_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.source, t.postId] }),
    index('airdrop_posts_pending').on(t.state, t.postedAt),
    check('airdrop_posts_state', sql`${t.state} IN ('pending', 'read', 'failed', 'skipped')`),
    check('airdrop_posts_text', sql`length(${t.text}) <= 8000`),
    check('airdrop_posts_url', sql`${t.url} ~ ${HTTPS} AND length(${t.url}) <= 2048`),
  ],
);

/**
 * A project of the radar (A8c, ADR 0038): one per project the channel's posts name as an
 * opportunity, without a card. Its signals are the proposals pointing to it; the operator decides
 * what to do with it, and a card written after the analysis closes it. Global, like the cards.
 */
export const airdropCandidates = pgTable(
  'airdrop_candidates',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    name: text('name').notNull(),
    /** `new`, `analyze` (to research), `watch`, `ignored`, `card` (a card was written from it). */
    state: text('state').notNull().default('new'),
    /** When the state last changed: the posts after it are news to the operator. */
    stateAt: timestamp('state_at', { withTimezone: true }).notNull().defaultNow(),
    note: text('note').notNull().default(''),
    /** The card written from it. */
    projectId: uuid('project_id').references(() => airdropProjects.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check('airdrop_candidates_state', sql`${t.state} IN ('new', 'analyze', 'watch', 'ignored', 'card')`),
    check('airdrop_candidates_name', sql`length(${t.name}) BETWEEN 1 AND 80`),
    check('airdrop_candidates_note', sql`length(${t.note}) <= 2000`),
  ],
);

/** What a post proposes for one project: news about a card, or a signal of the radar. */
export const airdropProposals = pgTable(
  'airdrop_proposals',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    source: text('source').notNull(),
    postId: integer('post_id').notNull(),
    /** The card it updates (or, once approved, the card it went to); null for a signal of the radar. */
    projectId: uuid('project_id').references(() => airdropProjects.id, { onDelete: 'set null' }),
    /** The candidate it is a signal of (A8c); null for news about a card. */
    candidateId: uuid('candidate_id').references(() => airdropCandidates.id, { onDelete: 'set null' }),
    name: text('name').notNull(),
    /** The project as the post describes it (`ExtractedProject` of core). */
    project: jsonb('project').notNull(),
    state: text('state').notNull().default('open'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
  },
  (t) => [
    foreignKey({ columns: [t.source, t.postId], foreignColumns: [airdropPosts.source, airdropPosts.postId] }).onDelete(
      'cascade',
    ),
    index('airdrop_proposals_open').on(t.state, t.createdAt),
    index('airdrop_proposals_post').on(t.source, t.postId),
    index('airdrop_proposals_candidate').on(t.candidateId),
    check('airdrop_proposals_state', sql`${t.state} IN ('open', 'approved', 'dismissed')`),
    check('airdrop_proposals_name', sql`length(${t.name}) BETWEEN 1 AND 80`),
  ],
);

export interface AirdropRaiseRecord {
  /** ISO instant. */
  at: string;
  round: string | null;
  amountUsd: string | null;
  valuationUsd: string | null;
  leadInvestors: string[];
  otherInvestors: string[];
}

export interface AirdropHackRecord {
  /** ISO instant. */
  at: string;
  lostUsd: string | null;
  returnedUsd: string | null;
  classification: string | null;
}

/**
 * Public facts about a card's project (A3), read by the worker from DefiLlama: one row per card,
 * replaced at every reading, removed when nothing is known. Global like the cards.
 */
export const airdropFacts = pgTable(
  'airdrop_facts',
  {
    projectId: uuid('project_id')
      .primaryKey()
      .references(() => airdropProjects.id, { onDelete: 'cascade' }),
    /** The DefiLlama project read; null when only the token is known. */
    defillamaSlug: text('defillama_slug'),
    defillamaName: text('defillama_name'),
    /** `card` when the card names the id, `name` when it was found by the card's name. */
    matchedBy: text('matched_by'),
    tvlUsd: numeric('tvl_usd'),
    /** Percent over 30 days. */
    tvlChange30d: numeric('tvl_change_30d'),
    firstTvlAt: timestamp('first_tvl_at', { withTimezone: true }),
    raises: jsonb('raises').$type<AirdropRaiseRecord[]>().notNull().default([]),
    hacks: jsonb('hacks').$type<AirdropHackRecord[]>().notNull().default([]),
    coingeckoId: text('coingecko_id'),
    tokenSymbol: text('token_symbol'),
    tokenPriceUsd: numeric('token_price_usd'),
    marketCapUsd: numeric('market_cap_usd'),
    checkedAt: timestamp('checked_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check('airdrop_facts_matched', sql`${t.matchedBy} IN ('card', 'name')`),
    check('airdrop_facts_defillama', sql`${t.defillamaSlug} ~ ${PROVIDER_ID}`),
    check('airdrop_facts_coingecko', sql`${t.coingeckoId} ~ ${PROVIDER_ID}`),
    check('airdrop_facts_amounts', sql`${t.tvlUsd} >= 0 AND ${t.tokenPriceUsd} > 0 AND ${t.marketCapUsd} >= 0`),
  ],
);

/**
 * A workspace wallet's account on a trading venue (A5): its equity and PnL at the last reading, and
 * how far back its fills were read. Tenant data (forced RLS): the address is the user's.
 */
export const venueAccounts = pgTable(
  'venue_accounts',
  {
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    walletId: uuid('wallet_id')
      .notNull()
      .references(() => wallets.id, { onDelete: 'cascade' }),
    venue: text('venue').notNull(),
    /** False when the venue has no account at the wallet's address. */
    found: boolean('found').notNull(),
    equityUsd: numeric('equity_usd'),
    pnlUsd: numeric('pnl_usd'),
    /** The newest fill stored: the next reading stops there. */
    newestAt: timestamp('newest_at', { withTimezone: true }),
    /** Older fills are still to read, at or before this time; null once all were read. */
    resumeAt: timestamp('resume_at', { withTimezone: true }),
    complete: boolean('complete').notNull().default(false),
    checkedAt: timestamp('checked_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.walletId, t.venue] }),
    index('venue_accounts_tenant').on(t.tenantId),
    check('venue_accounts_venue', sql`${t.venue} IN ('pacifica')`),
    check('venue_accounts_equity', sql`${t.equityUsd} >= 0`),
  ],
);

/** The fills of a workspace wallet on a trading venue (A5): its volume, fees and realized PnL. */
export const venueFills = pgTable(
  'venue_fills',
  {
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    walletId: uuid('wallet_id')
      .notNull()
      .references(() => wallets.id, { onDelete: 'cascade' }),
    venue: text('venue').notNull(),
    /** The venue's id of the fill. */
    fillId: text('fill_id').notNull(),
    at: timestamp('at', { withTimezone: true }).notNull(),
    notionalUsd: numeric('notional_usd').notNull(),
    feeUsd: numeric('fee_usd').notNull(),
    pnlUsd: numeric('pnl_usd').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.walletId, t.venue, t.fillId] }),
    index('venue_fills_time').on(t.tenantId, t.venue, t.at),
    check('venue_fills_venue', sql`${t.venue} IN ('pacifica')`),
    check('venue_fills_notional', sql`${t.notionalUsd} >= 0`),
    check('venue_fills_id', sql`length(${t.fillId}) BETWEEN 1 AND 100`),
  ],
);

/**
 * Rewards a workspace wallet earned and has not claimed yet (A6), as the distributor (Merkl) last
 * said: replaced at every reading of the wallet. Amounts in the token's base units (ADR 0003).
 */
export const claimableRewards = pgTable(
  'claimable_rewards',
  {
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    walletId: uuid('wallet_id')
      .notNull()
      .references(() => wallets.id, { onDelete: 'cascade' }),
    source: text('source').notNull(),
    /** The network it is claimed on (CAIP-2). */
    chainId: text('chain_id').notNull(),
    /** The reward token (CAIP-19). */
    assetId: text('asset_id').notNull(),
    symbol: text('symbol').notNull(),
    decimals: smallint('decimals').notNull(),
    /** Claimable now, in base units. */
    claimable: numeric('claimable').notNull(),
    /** Claimable after the next distribution, in base units. */
    pending: numeric('pending').notNull(),
    priceUsd: numeric('price_usd'),
    checkedAt: timestamp('checked_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.walletId, t.source, t.chainId, t.assetId] }),
    index('claimable_rewards_tenant').on(t.tenantId),
    check('claimable_rewards_source', sql`${t.source} IN ('merkl')`),
    check('claimable_rewards_symbol', sql`length(${t.symbol}) BETWEEN 1 AND 40`),
    check('claimable_rewards_decimals', sql`${t.decimals} BETWEEN 0 AND 255`),
    check('claimable_rewards_amounts', sql`${t.claimable} >= 0 AND ${t.pending} >= 0`),
    check('claimable_rewards_price', sql`${t.priceUsd} >= 0`),
  ],
);

/** The alerts a workspace dismissed (A6), by key: an alert about something new has a new key. */
export const airdropAlertDismissals = pgTable(
  'airdrop_alert_dismissals',
  {
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    key: text('key').notNull(),
    dismissedAt: timestamp('dismissed_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.tenantId, t.key] }),
    check('airdrop_alert_dismissals_key', sql`length(${t.key}) BETWEEN 1 AND 300`),
  ],
);

/**
 * A card's logo (A8): downloaded once by the curator, served by the API so that no browser calls
 * a third-party site. PNG, JPEG or WebP only (SVG can carry scripts), at most 256 KB. Global.
 */
export const airdropLogos = pgTable(
  'airdrop_logos',
  {
    projectId: uuid('project_id')
      .primaryKey()
      .references(() => airdropProjects.id, { onDelete: 'cascade' }),
    mime: text('mime').notNull(),
    bytes: bytea('bytes').notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check('airdrop_logos_mime', sql`${t.mime} IN ('image/png', 'image/jpeg', 'image/webp')`),
    check('airdrop_logos_size', sql`octet_length(${t.bytes}) BETWEEN 1 AND 262144`),
  ],
);

/** The points a workspace typed for a card, one value per day (A8): the history of its progress. */
export const airdropPoints = pgTable(
  'airdrop_points',
  {
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    projectId: uuid('project_id')
      .notNull()
      .references(() => airdropProjects.id, { onDelete: 'cascade' }),
    day: date('day', { mode: 'string' }).notNull(),
    points: numeric('points').notNull(),
    /** `noted` by hand, or `read` from the program by the wallets' addresses (A10). */
    source: text('source').notNull().default('noted'),
  },
  (t) => [
    primaryKey({ columns: [t.tenantId, t.projectId, t.day] }),
    check('airdrop_points_points', sql`${t.points} >= 0`),
    check('airdrop_points_source', sql`${t.source} IN ('noted', 'read')`),
  ],
);

/**
 * The tasks a workspace did, day by day (A9): a row each time a task is checked, removed when it is
 * unchecked. The title is kept as it was, so the history outlives a task renamed or dropped.
 */
export const airdropTaskLog = pgTable(
  'airdrop_task_log',
  {
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    projectId: uuid('project_id')
      .notNull()
      .references(() => airdropProjects.id, { onDelete: 'cascade' }),
    taskId: uuid('task_id').notNull(),
    day: date('day', { mode: 'string' }).notNull(),
    title: text('title').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.tenantId, t.projectId, t.taskId, t.day] }),
    check('airdrop_task_log_title', sql`length(${t.title}) BETWEEN 1 AND 200`),
  ],
);
