import type {
  AirdropAccount,
  AirdropCategory,
  AirdropCost,
  AirdropDeadline,
  AirdropKeyFact,
  AirdropPointSource,
  AirdropPriority,
  AirdropReferral,
  AirdropRequirement,
  AirdropStatus,
  AirdropVenue,
  LinkKind,
  LogoMime,
  TaskKind,
  TaskRepeat,
  TrackingState,
  TradingGoal,
} from '@defigents/api-contract';
import {
  databaseError,
  inviteAllowed,
  schema,
  withTenant,
  withUser,
  type Database,
  type TenantContext,
  type Transaction,
} from '@defigents/db';
import { and, asc, desc, eq, sql } from 'drizzle-orm';
import { AirdropExistsError } from '../errors.ts';
import type { TaskLogChanges, TaskLogRow } from './airdrop-farming.ts';

const {
  airdropFacts,
  airdropLogos,
  airdropPoints,
  airdropProjects,
  airdropTaskLog,
  airdropTasks,
  airdropTracking,
  airdropUpdates,
  wallets,
} = schema;

const UNIQUE_VIOLATION = '23505';
/** The timeline shown on a card: the newest updates. */
const UPDATES_SHOWN = 100;
const WEEK_MS = 7 * 86_400_000;
/** The points history shown on a card: the newest days. */
const POINTS_SHOWN = 90;
/** The task log read for a card: its newest days. */
const LOG_DAYS = 60;

/** A link as stored: those saved before A8 have no kind. */
export interface StoredLink {
  readonly label: string;
  readonly url: string;
  readonly kind?: LinkKind | undefined;
}

export interface ProjectRow {
  readonly id: string;
  readonly name: string;
  readonly ticker: string | null;
  readonly category: AirdropCategory;
  readonly status: AirdropStatus;
  readonly chains: readonly string[];
  readonly raisedUsd: string | null;
  readonly backers: readonly string[];
  readonly cost: AirdropCost | null;
  readonly why: string;
  readonly links: readonly StoredLink[];
  readonly deadlines: readonly AirdropDeadline[];
  readonly sourceUrl: string | null;
  readonly defillamaSlug: string | null;
  readonly coingeckoId: string | null;
  readonly contracts: readonly string[];
  readonly venue: AirdropVenue | null;
  readonly pointsSource: AirdropPointSource | null;
  readonly tagline: string | null;
  readonly priority: AirdropPriority | null;
  readonly risks: readonly string[];
  readonly requirements: readonly AirdropRequirement[];
  readonly capital: string | null;
  readonly timeNeeded: string | null;
  readonly keyFacts: readonly AirdropKeyFact[];
  /** A day, `2026-12-10`. */
  readonly reviewedAt: string | null;
  readonly referral: AirdropReferral | null;
  readonly published: boolean;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

/** The facts the worker read about a card's project (A3). */
export type FactsRow = typeof airdropFacts.$inferSelect;

export interface TaskRow {
  readonly id: string;
  readonly projectId: string;
  readonly title: string;
  readonly url: string | null;
  readonly repeat: TaskRepeat;
  readonly kind: TaskKind;
  readonly trading: TradingGoal | null;
}

export interface UpdateRow {
  readonly id: string;
  readonly postedAt: Date;
  readonly text: string;
  readonly sourceUrl: string | null;
}

export interface TrackingRow {
  readonly projectId: string;
  readonly state: TrackingState;
  readonly walletIds: readonly string[];
  readonly tasksDone: Readonly<Record<string, string>>;
  readonly spentUsd: string | null;
  readonly points: string | null;
  readonly notes: string | null;
  readonly accounts: readonly AirdropAccount[];
  readonly updatedAt: Date;
}

/** What the workspace farmed of a card, for the list (A9). */
export interface FarmedRow {
  /** The last day it noted points, and the points it had a week ago. */
  readonly pointsDay: string | null;
  readonly pointsWeekAgo: string | null;
  /** The last points were read from the program (A10), not typed. */
  readonly pointsRead: boolean;
  /** The last day it typed points: a reading is not farming. */
  readonly notedDay: string | null;
  /** The last day it checked a task. */
  readonly taskDay: string | null;
}

export interface CatalogRead {
  readonly projects: ProjectRow[];
  readonly tasks: TaskRow[];
  readonly tracking: TrackingRow[];
  /** The last transaction the workspace's wallets sent to each card's contracts (A4). */
  readonly lastActivity: ReadonlyMap<string, Date>;
  /** When each card's logo was set (A8). */
  readonly logos: ReadonlyMap<string, Date>;
  readonly farmed: ReadonlyMap<string, FarmedRow>;
}

/** Points a workspace typed for a card on a day (A8). */
export interface PointsRow {
  readonly day: string;
  readonly points: string;
  /** Read from the program (A10), not typed. */
  readonly read: boolean;
}

/** A card's logo (A8). */
export interface LogoRow {
  readonly mime: LogoMime;
  readonly bytes: Buffer;
  readonly updatedAt: Date;
}

/** A transaction a wallet of the workspace sent to a card's contracts (A4). */
export interface ActivityRow {
  readonly walletId: string;
  readonly ts: Date;
  /** Base units of `feeAssetId`. */
  readonly fee: string;
  readonly feeAssetId: string;
}

/** The fills of the workspace's wallets on a card's venue, added up (A5). */
export interface FillTotals {
  readonly fills: number;
  readonly volumeUsd: string;
  readonly volume7dUsd: string;
  readonly feesUsd: string;
  readonly realizedPnlUsd: string;
  readonly firstAt: Date | null;
  readonly lastAt: Date | null;
}

/** A wallet's account on a card's venue at its last reading (A5). */
export interface VenueAccountRow {
  readonly found: boolean;
  readonly equityUsd: string | null;
  readonly pnlUsd: string | null;
  readonly complete: boolean;
  readonly checkedAt: Date;
}

export interface TradingRead {
  readonly totals: FillTotals;
  readonly accounts: readonly VenueAccountRow[];
}

export interface CardRead {
  readonly project: ProjectRow;
  readonly tasks: TaskRow[];
  readonly updates: UpdateRow[];
  readonly tracking: TrackingRow | undefined;
  readonly facts: FactsRow | undefined;
  /** Oldest first; empty when the card names no contracts. */
  readonly activity: ActivityRow[];
  /** Undefined when the card names no venue. */
  readonly trading: TradingRead | undefined;
  /** The workspace's wallets, to drop the ids of those removed since. */
  readonly walletIds: ReadonlySet<string>;
  /** When the logo was set; undefined without one. */
  readonly logoAt: Date | undefined;
  /** Oldest first. */
  readonly points: PointsRow[];
  /** Every day the workspace checked a task or noted points (A9). */
  readonly farmDays: string[];
  /** The tasks checked in the newest days farmed. */
  readonly taskLog: TaskLogRow[];
}

/** What the workspace saves, with what it needs to compute it. */
export interface TrackingInput {
  readonly tasks: readonly TaskRow[];
  readonly previous: TrackingRow | undefined;
  readonly walletIds: ReadonlySet<string>;
}

export interface TrackingRecord {
  readonly state: TrackingState;
  readonly walletIds: readonly string[];
  readonly tasksDone: Record<string, string>;
  readonly spentUsd: string | null;
  readonly points: string | null;
  readonly notes: string | null;
  readonly accounts: readonly AirdropAccount[];
  /** How the log of the tasks done changes (A9). */
  readonly log: TaskLogChanges;
}

/** A card as the definer function takes it (snake case keys). */
export interface CardRecord {
  readonly name: string;
  readonly ticker: string | null;
  readonly category: AirdropCategory;
  readonly status: AirdropStatus;
  readonly chains: readonly string[];
  readonly raised_usd: string | null;
  readonly backers: readonly string[];
  readonly cost: AirdropCost | null;
  readonly why: string;
  readonly links: readonly StoredLink[];
  readonly deadlines: readonly AirdropDeadline[];
  readonly source_url: string | null;
  readonly defillama_slug: string | null;
  readonly coingecko_id: string | null;
  readonly contracts: readonly string[];
  readonly venue: AirdropVenue | null;
  readonly points_source: AirdropPointSource | null;
  readonly tagline: string | null;
  readonly priority: AirdropPriority | null;
  readonly risks: readonly string[];
  readonly requirements: readonly AirdropRequirement[];
  readonly capital: string | null;
  readonly time_needed: string | null;
  readonly key_facts: readonly AirdropKeyFact[];
  readonly reviewed_at: string | null;
  readonly referral: AirdropReferral | null;
  /** Null: a new card is a draft, a card replaced keeps its state. */
  readonly published: boolean | null;
  readonly tasks: readonly {
    id?: string | undefined;
    title: string;
    url: string | null;
    repeat: TaskRepeat;
    kind: TaskKind;
    trading: TradingGoal | null;
  }[];
}

const projectColumns = {
  id: airdropProjects.id,
  name: airdropProjects.name,
  ticker: airdropProjects.ticker,
  category: airdropProjects.category,
  status: airdropProjects.status,
  chains: airdropProjects.chains,
  raisedUsd: airdropProjects.raisedUsd,
  backers: airdropProjects.backers,
  cost: airdropProjects.cost,
  why: airdropProjects.why,
  links: airdropProjects.links,
  deadlines: airdropProjects.deadlines,
  sourceUrl: airdropProjects.sourceUrl,
  defillamaSlug: airdropProjects.defillamaSlug,
  coingeckoId: airdropProjects.coingeckoId,
  contracts: airdropProjects.contracts,
  venue: airdropProjects.venue,
  pointsSource: airdropProjects.pointsSource,
  tagline: airdropProjects.tagline,
  priority: airdropProjects.priority,
  risks: airdropProjects.risks,
  requirements: airdropProjects.requirements,
  capital: airdropProjects.capital,
  timeNeeded: airdropProjects.timeNeeded,
  keyFacts: airdropProjects.keyFacts,
  reviewedAt: airdropProjects.reviewedAt,
  referral: airdropProjects.referral,
  published: airdropProjects.published,
  createdAt: airdropProjects.createdAt,
  updatedAt: airdropProjects.updatedAt,
};

const taskColumns = {
  id: airdropTasks.id,
  projectId: airdropTasks.projectId,
  title: airdropTasks.title,
  url: airdropTasks.url,
  repeat: airdropTasks.repeat,
  kind: airdropTasks.kind,
  trading: airdropTasks.trading,
};

const trackingColumns = {
  projectId: airdropTracking.projectId,
  state: airdropTracking.state,
  walletIds: airdropTracking.walletIds,
  tasksDone: airdropTracking.tasksDone,
  spentUsd: airdropTracking.spentUsd,
  points: airdropTracking.points,
  notes: airdropTracking.notes,
  accounts: airdropTracking.accounts,
  updatedAt: airdropTracking.updatedAt,
};

/** The database keeps the enums as checked text: read back as the contract's types. */
type CheckedText = 'category' | 'status' | 'cost' | 'venue' | 'pointsSource' | 'priority' | 'requirements' | 'links';
const asProject = (
  row: {
    category: string;
    status: string;
    cost: string | null;
    venue: string | null;
    pointsSource: string | null;
    priority: string | null;
    requirements: string[];
    links: { label: string; url: string; kind?: string }[];
  } & Omit<ProjectRow, CheckedText>,
): ProjectRow => ({
  ...row,
  category: row.category as AirdropCategory,
  status: row.status as AirdropStatus,
  cost: row.cost as AirdropCost | null,
  venue: row.venue as AirdropVenue | null,
  pointsSource: row.pointsSource as AirdropPointSource | null,
  priority: row.priority as AirdropPriority | null,
  requirements: row.requirements as AirdropRequirement[],
  links: row.links as StoredLink[],
});
const asTask = (
  row: Omit<TaskRow, 'repeat' | 'kind' | 'trading'> & { repeat: string; kind: string; trading: unknown },
): TaskRow => ({
  ...row,
  repeat: row.repeat as TaskRepeat,
  kind: row.kind as TaskKind,
  trading: row.trading as TradingGoal | null,
});
const asTracking = (row: Omit<TrackingRow, 'state'> & { state: string }): TrackingRow => ({
  ...row,
  state: row.state as TrackingState,
});

async function tasksOf(tx: Transaction, projectId: string): Promise<TaskRow[]> {
  const rows = await tx
    .select(taskColumns)
    .from(airdropTasks)
    .where(eq(airdropTasks.projectId, projectId))
    .orderBy(asc(airdropTasks.position));
  return rows.map(asTask);
}

/** The workspace's tracking of a card (RLS keeps it to the workspace). */
async function trackingOf(tx: Transaction, projectId: string): Promise<TrackingRow | undefined> {
  const [row] = await tx.select(trackingColumns).from(airdropTracking).where(eq(airdropTracking.projectId, projectId));
  return row ? asTracking(row) : undefined;
}

/**
 * A transaction of the workspace that calls one of a card's contracts: the wallet sent it (it paid
 * the fee) to the contract (EVM, compared in lower case; the history keeps the contract called as
 * the counterparty) or it called the program (Solana). Only the wallets the workspace uses for the
 * card count, all of them when it names none. `p` is the card, `tr` its tracking, `t` the transaction.
 */
const CALLS_CARD = sql`t.fee IS NOT NULL
  AND (lower(t.counterparty) = ANY(p.contracts) OR t.counterparty = ANY(p.contracts) OR t.programs && p.contracts)
  AND (tr.wallet_ids IS NULL OR cardinality(tr.wallet_ids) = 0 OR t.wallet_id = ANY(tr.wallet_ids))`;

/**
 * A row of a workspace wallet on the card's venue (`alias.wallet_id`): only the wallets the
 * workspace uses for the card count, all of them when it names none. `tr` is the card's tracking.
 */
const usesWallet = (alias: 'a' | 'f') =>
  sql.raw(`(tr.wallet_ids IS NULL OR cardinality(tr.wallet_ids) = 0 OR ${alias}.wallet_id = ANY(tr.wallet_ids))`);

interface ActivitySqlRow extends Record<string, unknown> {
  wallet_id: string;
  ts: Date | string;
  fee: string;
  fee_asset_id: string;
}

async function activityOf(tx: Transaction, projectId: string): Promise<ActivityRow[]> {
  const { rows } = await tx.execute<ActivitySqlRow>(sql`
    SELECT t.wallet_id, t.ts, t.fee::text AS fee, t.fee_asset_id
      FROM airdrop_projects p
      LEFT JOIN airdrop_tracking tr ON tr.project_id = p.id
      JOIN wallet_transactions t ON ${CALLS_CARD}
     WHERE p.id = ${projectId} AND cardinality(p.contracts) > 0
     ORDER BY t.ts`);
  return rows.map((r) => ({ walletId: r.wallet_id, ts: new Date(r.ts), fee: r.fee, feeAssetId: r.fee_asset_id }));
}

async function lastActivityOf(tx: Transaction): Promise<Map<string, Date>> {
  const { rows } = await tx.execute<{ project_id: string; last_at: Date | string }>(sql`
    SELECT project_id, max(last_at) AS last_at FROM (
      SELECT p.id AS project_id, max(t.ts) AS last_at
        FROM airdrop_projects p
        LEFT JOIN airdrop_tracking tr ON tr.project_id = p.id
        JOIN wallet_transactions t ON ${CALLS_CARD}
       WHERE cardinality(p.contracts) > 0
       GROUP BY p.id
      UNION ALL
      SELECT p.id, max(f.at)
        FROM airdrop_projects p
        LEFT JOIN airdrop_tracking tr ON tr.project_id = p.id
        JOIN venue_fills f ON f.venue = p.venue AND ${usesWallet('f')}
       GROUP BY p.id
    ) AS last GROUP BY project_id`);
  return new Map(rows.map((r) => [r.project_id, new Date(r.last_at)]));
}

/** A time as the driver returns it. */
type SqlTime = Date | string;

interface TotalsSqlRow extends Record<string, unknown> {
  fills: number;
  volume: string;
  volume_7d: string;
  fees: string;
  realized: string;
  first_at: SqlTime | null;
  last_at: SqlTime | null;
}

const dateOrNull = (value: SqlTime | null): Date | null => (value === null ? null : new Date(value));

async function tradingOf(tx: Transaction, projectId: string, weekAgo: Date): Promise<TradingRead> {
  const { rows } = await tx.execute<TotalsSqlRow>(sql`
    SELECT count(*)::int AS fills,
           coalesce(sum(f.notional_usd), 0)::text AS volume,
           coalesce(sum(f.notional_usd) FILTER (WHERE f.at >= ${weekAgo.toISOString()}::timestamptz), 0)::text AS volume_7d,
           coalesce(sum(f.fee_usd), 0)::text AS fees,
           coalesce(sum(f.pnl_usd), 0)::text AS realized,
           min(f.at) AS first_at, max(f.at) AS last_at
      FROM airdrop_projects p
      LEFT JOIN airdrop_tracking tr ON tr.project_id = p.id
      JOIN venue_fills f ON f.venue = p.venue AND ${usesWallet('f')}
     WHERE p.id = ${projectId}`);
  const t = rows[0];
  const { rows: accounts } = await tx.execute<{
    found: boolean;
    equity_usd: string | null;
    pnl_usd: string | null;
    complete: boolean;
    checked_at: SqlTime;
  }>(sql`
    SELECT a.found, a.equity_usd::text, a.pnl_usd::text, a.complete, a.checked_at
      FROM airdrop_projects p
      LEFT JOIN airdrop_tracking tr ON tr.project_id = p.id
      JOIN venue_accounts a ON a.venue = p.venue AND ${usesWallet('a')}
     WHERE p.id = ${projectId}`);
  return {
    totals: {
      fills: t?.fills ?? 0,
      volumeUsd: t?.volume ?? '0',
      volume7dUsd: t?.volume_7d ?? '0',
      feesUsd: t?.fees ?? '0',
      realizedPnlUsd: t?.realized ?? '0',
      firstAt: dateOrNull(t?.first_at ?? null),
      lastAt: dateOrNull(t?.last_at ?? null),
    },
    accounts: accounts.map((a) => ({
      found: a.found,
      equityUsd: a.equity_usd,
      pnlUsd: a.pnl_usd,
      complete: a.complete,
      checkedAt: new Date(a.checked_at),
    })),
  };
}

async function logosOf(tx: Transaction): Promise<Map<string, Date>> {
  const rows = await tx
    .select({ projectId: airdropLogos.projectId, updatedAt: airdropLogos.updatedAt })
    .from(airdropLogos);
  return new Map(rows.map((r) => [r.projectId, r.updatedAt]));
}

async function pointsOf(tx: Transaction, projectId: string): Promise<PointsRow[]> {
  const rows = await tx
    .select({ day: airdropPoints.day, points: airdropPoints.points, source: airdropPoints.source })
    .from(airdropPoints)
    .where(eq(airdropPoints.projectId, projectId))
    .orderBy(desc(airdropPoints.day))
    .limit(POINTS_SHOWN);
  return rows.map((r) => ({ day: r.day, points: r.points, read: r.source === 'read' })).toReversed();
}

/** Every day the workspace farmed a card: it checked a task or noted its points (a reading is not farming, A10). */
async function farmDaysOf(tx: Transaction, projectId: string): Promise<string[]> {
  const { rows } = await tx.execute<{ day: string }>(sql`
    SELECT day::text AS day FROM airdrop_task_log WHERE project_id = ${projectId}
    UNION
    SELECT day::text FROM airdrop_points WHERE project_id = ${projectId} AND source = 'noted'`);
  return rows.map((r) => r.day);
}

/** The tasks checked in the newest days farmed. */
async function taskLogOf(tx: Transaction, projectId: string): Promise<TaskLogRow[]> {
  const { rows } = await tx.execute<{ task_id: string; day: string; title: string }>(sql`
    SELECT task_id, day::text AS day, title FROM airdrop_task_log
     WHERE project_id = ${projectId}
       AND day IN (SELECT DISTINCT day FROM airdrop_task_log WHERE project_id = ${projectId}
                    ORDER BY day DESC LIMIT ${LOG_DAYS})`);
  return rows.map((r) => ({ taskId: r.task_id, day: r.day, title: r.title }));
}

interface FarmedSqlRow extends Record<string, unknown> {
  project_id: string;
  points_day: string | null;
  points_week_ago: string | null;
  points_read: boolean | null;
  noted_day: string | null;
  task_day: string | null;
}

/** For each card the workspace farmed: its last points, those of a week ago, its last task (A9). */
async function farmedOf(tx: Transaction, weekAgo: string): Promise<Map<string, FarmedRow>> {
  const { rows } = await tx.execute<FarmedSqlRow>(sql`
    SELECT ids.project_id,
           (SELECT max(day)::text FROM airdrop_points p WHERE p.project_id = ids.project_id) AS points_day,
           (SELECT p.points::text FROM airdrop_points p
             WHERE p.project_id = ids.project_id AND p.day <= ${weekAgo}::date
             ORDER BY p.day DESC LIMIT 1) AS points_week_ago,
           (SELECT p.source = 'read' FROM airdrop_points p WHERE p.project_id = ids.project_id
             ORDER BY p.day DESC LIMIT 1) AS points_read,
           (SELECT max(day)::text FROM airdrop_points p
             WHERE p.project_id = ids.project_id AND p.source = 'noted') AS noted_day,
           (SELECT max(day)::text FROM airdrop_task_log l WHERE l.project_id = ids.project_id) AS task_day
      FROM (SELECT project_id FROM airdrop_points UNION SELECT project_id FROM airdrop_task_log) AS ids`);
  return new Map(
    rows.map((r) => [
      r.project_id,
      {
        pointsDay: r.points_day,
        pointsWeekAgo: r.points_week_ago,
        pointsRead: r.points_read === true,
        notedDay: r.noted_day,
        taskDay: r.task_day,
      },
    ]),
  );
}

async function walletIdsOf(tx: Transaction): Promise<Set<string>> {
  const rows = await tx.select({ id: wallets.id }).from(wallets);
  return new Set(rows.map((w) => w.id));
}

async function notePointsOn(
  tx: Transaction,
  tenantId: string,
  projectId: string,
  day: string,
  points: string,
): Promise<void> {
  await tx
    .insert(airdropPoints)
    .values({ tenantId, projectId, day, points, source: 'noted' })
    .onConflictDoUpdate({
      target: [airdropPoints.tenantId, airdropPoints.projectId, airdropPoints.day],
      set: { points, source: 'noted' },
    });
}

/** Logs the tasks checked as done on `day` and takes out those unchecked (A9). */
async function applyLog(
  tx: Transaction,
  tenantId: string,
  projectId: string,
  day: string,
  log: TaskLogChanges,
): Promise<void> {
  if (log.added.length > 0) {
    await tx
      .insert(airdropTaskLog)
      .values(log.added.map((task) => ({ tenantId, projectId, taskId: task.taskId, day, title: task.title })))
      .onConflictDoNothing();
  }
  for (const task of log.removed) {
    await tx
      .delete(airdropTaskLog)
      .where(
        and(
          eq(airdropTaskLog.projectId, projectId),
          eq(airdropTaskLog.taskId, task.taskId),
          eq(airdropTaskLog.day, task.day),
        ),
      );
  }
}

/**
 * The airdrop catalog (global, read by any workspace) and each workspace's tracking (forced RLS).
 * The catalog is written only through the definer functions of migration 0076, which answer the
 * platform's own account and nobody else.
 */
export class AirdropRepository {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  /** The catalog with what the workspace did; `weekAgo` (a day) sets the points of a week ago. */
  catalog(ctx: TenantContext, weekAgo: string): Promise<CatalogRead> {
    return withTenant(this.#db, ctx, async (tx) => {
      const projects = await tx.select(projectColumns).from(airdropProjects);
      const tasks = await tx.select(taskColumns).from(airdropTasks).orderBy(asc(airdropTasks.position));
      const tracking = await tx.select(trackingColumns).from(airdropTracking);
      return {
        projects: projects.map(asProject),
        tasks: tasks.map(asTask),
        tracking: tracking.map(asTracking),
        lastActivity: await lastActivityOf(tx),
        logos: await logosOf(tx),
        farmed: await farmedOf(tx, weekAgo),
      };
    });
  }

  /** A card with what the workspace did about it; `now` sets the week of the venue's recent volume. */
  card(ctx: TenantContext, projectId: string, now: Date): Promise<CardRead | undefined> {
    return withTenant(this.#db, ctx, async (tx) => {
      const [project] = await tx.select(projectColumns).from(airdropProjects).where(eq(airdropProjects.id, projectId));
      if (!project) return undefined;
      const updates = await tx
        .select({
          id: airdropUpdates.id,
          postedAt: airdropUpdates.postedAt,
          text: airdropUpdates.text,
          sourceUrl: airdropUpdates.sourceUrl,
        })
        .from(airdropUpdates)
        .where(eq(airdropUpdates.projectId, projectId))
        .orderBy(desc(airdropUpdates.postedAt))
        .limit(UPDATES_SHOWN);
      const [facts] = await tx.select().from(airdropFacts).where(eq(airdropFacts.projectId, projectId));
      const [logo] = await tx
        .select({ updatedAt: airdropLogos.updatedAt })
        .from(airdropLogos)
        .where(eq(airdropLogos.projectId, projectId));
      return {
        project: asProject(project),
        tasks: await tasksOf(tx, projectId),
        updates,
        tracking: await trackingOf(tx, projectId),
        facts,
        activity: await activityOf(tx, projectId),
        trading: project.venue === null ? undefined : await tradingOf(tx, projectId, new Date(now.getTime() - WEEK_MS)),
        walletIds: await walletIdsOf(tx),
        logoAt: logo?.updatedAt,
        points: await pointsOf(tx, projectId),
        farmDays: await farmDaysOf(tx, projectId),
        taskLog: await taskLogOf(tx, projectId),
      };
    });
  }

  /**
   * Saves the workspace's tracking of a card, and its points as those of the day given (A8); the
   * card's venue and points program, undefined when the card does not exist.
   */
  saveTracking(
    ctx: TenantContext,
    projectId: string,
    day: string,
    build: (input: TrackingInput) => TrackingRecord,
  ): Promise<{ venue: AirdropVenue | null; pointsSource: AirdropPointSource | null } | undefined> {
    return withTenant(this.#db, ctx, async (tx) => {
      const [project] = await tx
        .select({ venue: airdropProjects.venue, pointsSource: airdropProjects.pointsSource })
        .from(airdropProjects)
        .where(eq(airdropProjects.id, projectId));
      if (!project) return undefined;
      const previous = await trackingOf(tx, projectId);
      const { log, ...record } = build({
        tasks: await tasksOf(tx, projectId),
        previous,
        walletIds: await walletIdsOf(tx),
      });
      const values = {
        ...record,
        walletIds: [...record.walletIds],
        accounts: record.accounts.map((a) => ({ ...a })),
        updatedAt: new Date(),
      };
      await tx
        .insert(airdropTracking)
        .values({ tenantId: ctx.tenantId, projectId, ...values })
        .onConflictDoUpdate({ target: [airdropTracking.tenantId, airdropTracking.projectId], set: values });
      // Saving the tracking again does not note the same points again: only a change is a reading.
      if (record.points !== null && record.points !== previous?.points) {
        await notePointsOn(tx, ctx.tenantId, projectId, day, record.points);
      }
      await applyLog(tx, ctx.tenantId, projectId, day, log);
      return {
        venue: project.venue as AirdropVenue | null,
        pointsSource: project.pointsSource as AirdropPointSource | null,
      };
    });
  }

  /**
   * Notes the workspace's points on a card as today's (A9), tracking the card as farmed if it was
   * not tracked; false when the card does not exist.
   */
  notePoints(ctx: TenantContext, projectId: string, day: string, points: string): Promise<boolean> {
    return withTenant(this.#db, ctx, async (tx) => {
      const [project] = await tx
        .select({ id: airdropProjects.id })
        .from(airdropProjects)
        .where(eq(airdropProjects.id, projectId));
      if (!project) return false;
      await tx
        .insert(airdropTracking)
        .values({ tenantId: ctx.tenantId, projectId, state: 'farming', points })
        .onConflictDoUpdate({
          target: [airdropTracking.tenantId, airdropTracking.projectId],
          set: { points, updatedAt: new Date() },
        });
      await notePointsOn(tx, ctx.tenantId, projectId, day, points);
      return true;
    });
  }

  /** Stops tracking a card; false when the workspace did not track it. */
  removeTracking(ctx: TenantContext, projectId: string): Promise<boolean> {
    return withTenant(this.#db, ctx, async (tx) => {
      const removed = await tx
        .delete(airdropTracking)
        .where(and(eq(airdropTracking.tenantId, ctx.tenantId), eq(airdropTracking.projectId, projectId)))
        .returning({ projectId: airdropTracking.projectId });
      return removed.length > 0;
    });
  }

  /** Whether the account is the platform's own (ADR 0031): the only one that curates the catalog. */
  isCurator(userId: string): Promise<boolean> {
    return withUser(this.#db, userId, (tx) => inviteAllowed(tx));
  }

  /** Creates (id undefined) or replaces a card; its id, or undefined when it does not exist or the caller may not. */
  async saveCard(userId: string, projectId: string | undefined, card: CardRecord): Promise<string | undefined> {
    try {
      return await withUser(this.#db, userId, async (tx) => {
        const { rows } = await tx.execute<{ id: string | null }>(
          sql`SELECT app.airdrop_save(${projectId ?? null}::uuid, ${JSON.stringify(card)}::jsonb) AS id`,
        );
        return rows[0]?.id ?? undefined;
      });
    } catch (error) {
      if (databaseError(error)?.code === UNIQUE_VIOLATION) throw new AirdropExistsError();
      throw error;
    }
  }

  /** A card's id by its name, any case (the catalog is global): for the card import (A8). */
  async idByName(name: string): Promise<string | undefined> {
    const [row] = await this.#db
      .select({ id: airdropProjects.id })
      .from(airdropProjects)
      .where(sql`lower(${airdropProjects.name}) = lower(${name})`);
    return row?.id;
  }

  /** A card's tasks and timeline, for the card import (A8): it keeps the tasks and skips known lines. */
  async contents(projectId: string): Promise<{ tasks: { id: string; title: string }[]; updates: UpdateRow[] }> {
    const tasks = await this.#db
      .select({ id: airdropTasks.id, title: airdropTasks.title })
      .from(airdropTasks)
      .where(eq(airdropTasks.projectId, projectId));
    const updates = await this.#db
      .select({
        id: airdropUpdates.id,
        postedAt: airdropUpdates.postedAt,
        text: airdropUpdates.text,
        sourceUrl: airdropUpdates.sourceUrl,
      })
      .from(airdropUpdates)
      .where(eq(airdropUpdates.projectId, projectId));
    return { tasks, updates };
  }

  /** A card's logo, any logged-in account may see it (the catalog is global). */
  async logo(projectId: string): Promise<LogoRow | undefined> {
    const [row] = await this.#db
      .select({ mime: airdropLogos.mime, bytes: airdropLogos.bytes, updatedAt: airdropLogos.updatedAt })
      .from(airdropLogos)
      .where(eq(airdropLogos.projectId, projectId));
    return row ? { ...row, mime: row.mime as LogoMime } : undefined;
  }

  setLogo(userId: string, projectId: string, mime: LogoMime, bytes: Buffer): Promise<boolean> {
    return this.#curate(userId, sql`SELECT app.airdrop_set_logo(${projectId}::uuid, ${mime}, ${bytes}::bytea) AS ok`);
  }

  deleteLogo(userId: string, projectId: string): Promise<boolean> {
    return this.#curate(userId, sql`SELECT app.airdrop_delete_logo(${projectId}::uuid) AS ok`);
  }

  publish(userId: string, projectId: string, published: boolean): Promise<boolean> {
    return this.#curate(userId, sql`SELECT app.airdrop_publish(${projectId}::uuid, ${published}) AS ok`);
  }

  /** Runs a curation function answering a boolean, as the account given. */
  #curate(userId: string, query: ReturnType<typeof sql>): Promise<boolean> {
    return withUser(this.#db, userId, async (tx) => {
      const { rows } = await tx.execute<{ ok: boolean }>(query);
      return rows[0]?.ok === true;
    });
  }

  deleteCard(userId: string, projectId: string): Promise<boolean> {
    return withUser(this.#db, userId, async (tx) => {
      const { rows } = await tx.execute<{ ok: boolean }>(sql`SELECT app.airdrop_delete(${projectId}::uuid) AS ok`);
      return rows[0]?.ok === true;
    });
  }

  addUpdate(
    userId: string,
    projectId: string,
    update: { postedAt: Date; text: string; sourceUrl: string | null },
  ): Promise<string | undefined> {
    return withUser(this.#db, userId, async (tx) => {
      const { rows } = await tx.execute<{ id: string | null }>(
        sql`SELECT app.airdrop_add_update(${projectId}::uuid, ${update.postedAt.toISOString()}::timestamptz,
                                          ${update.text}, ${update.sourceUrl}) AS id`,
      );
      return rows[0]?.id ?? undefined;
    });
  }

  deleteUpdate(userId: string, projectId: string, updateId: string): Promise<boolean> {
    return withUser(this.#db, userId, async (tx) => {
      const { rows } = await tx.execute<{ ok: boolean }>(
        sql`SELECT app.airdrop_delete_update(${projectId}::uuid, ${updateId}::uuid) AS ok`,
      );
      return rows[0]?.ok === true;
    });
  }
}
