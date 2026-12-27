import { and, asc, desc, eq, gt, inArray, isNotNull, isNull, lte, ne, sql, type SQL } from 'drizzle-orm';
import type { Database, Transaction } from './client.ts';
import {
  fundingLimitProbes,
  fundingTrialEquity,
  fundingTrialEvents,
  fundingTrials,
  marketMetrics,
} from './schema/global.ts';

/**
 * The simulated funding bots (Agents 5, ADR 0045) and the funding they are judged on. Global tables:
 * read directly, written only through the functions of `defigents_strategist`. The points plans (ADR 0047),
 * the baskets of coins (ADR 0048) and Ichimoku (ADR 0059) are kept in the same tables and told apart by
 * the kind their configuration names; a trial names none.
 */
type Executor = Database | Transaction;

export type FundingTrialStatus = 'running' | 'stopping' | 'stopped';

export interface FundingTrialRow {
  readonly id: string;
  readonly config: unknown;
  readonly status: string;
  readonly state: unknown;
  readonly createdAt: Date;
  readonly steppedAt: Date | null;
  readonly stoppedAt: Date | null;
}

export interface FundingTrialStep {
  readonly at: Date;
  readonly state: unknown;
  readonly equity: string;
  /** The trial ends with this step. */
  readonly stopped: boolean;
  readonly events: readonly { readonly kind: string; readonly message: string; readonly details: unknown }[];
}

const written = async (db: Executor, call: ReturnType<typeof sql>): Promise<boolean> => {
  const result = await db.execute<{ written: boolean }>(sql`select ${call} as written`);
  return result.rows[0]?.written ?? false;
};

/** False when ten trials are already open. */
export function startFundingTrial(db: Executor, id: string, config: unknown): Promise<boolean> {
  return written(db, sql`app.start_funding_trial(${id}::uuid, ${JSON.stringify(config)}::jsonb)`);
}

/** Asks for a running trial to be closed; false when it was not running. */
export function stopFundingTrial(db: Executor, id: string): Promise<boolean> {
  return written(db, sql`app.stop_funding_trial(${id}::uuid)`);
}

/** False when the trial stopped meanwhile: nothing is written. */
export function saveFundingStep(db: Executor, id: string, step: FundingTrialStep): Promise<boolean> {
  const payload = JSON.stringify({ ...step, at: step.at.toISOString() });
  return written(db, sql`app.save_funding_step(${id}::uuid, ${payload}::jsonb)`);
}

const kind = sql<string | null>`${fundingTrials.config}->>'kind'`;
const isTrial = isNull(kind);
const isPlan = eq(kind, 'points-plan');
const isBasket = eq(kind, 'coin-basket');
const isIchimoku = eq(kind, 'ichimoku');

const openRows = (db: Executor, ofKind: SQL): Promise<FundingTrialRow[]> =>
  db
    .select()
    .from(fundingTrials)
    .where(and(ne(fundingTrials.status, 'stopped'), ofKind))
    .orderBy(asc(fundingTrials.createdAt));

const recentRows = (db: Executor, ofKind: SQL, limit: number): Promise<FundingTrialRow[]> =>
  db.select().from(fundingTrials).where(ofKind).orderBy(desc(fundingTrials.createdAt)).limit(limit);

const oneRow = async (db: Executor, ofKind: SQL, id: string): Promise<FundingTrialRow | undefined> => {
  const [row] = await db
    .select()
    .from(fundingTrials)
    .where(and(eq(fundingTrials.id, id), ofKind));
  return row;
};

/** What any of them was started with; undefined when there is no such trial. */
export async function fundingTrialConfig(db: Executor, id: string): Promise<unknown> {
  const [row] = await db.select({ config: fundingTrials.config }).from(fundingTrials).where(eq(fundingTrials.id, id));
  return row?.config;
}

/** The trials the worker still has to step, the oldest first. */
export const openFundingTrials = (db: Executor): Promise<FundingTrialRow[]> => openRows(db, isTrial);
export const recentFundingTrials = (db: Executor, limit: number): Promise<FundingTrialRow[]> =>
  recentRows(db, isTrial, limit);
export const fundingTrial = (db: Executor, id: string): Promise<FundingTrialRow | undefined> => oneRow(db, isTrial, id);

/** The same for the points plans; started, stopped and saved with the functions of the trials. */
export const openPointsPlans = (db: Executor): Promise<FundingTrialRow[]> => openRows(db, isPlan);
export const recentPointsPlans = (db: Executor, limit: number): Promise<FundingTrialRow[]> =>
  recentRows(db, isPlan, limit);
export const pointsPlan = (db: Executor, id: string): Promise<FundingTrialRow | undefined> => oneRow(db, isPlan, id);

/** And for the baskets of coins. */
export const openCoinBaskets = (db: Executor): Promise<FundingTrialRow[]> => openRows(db, isBasket);
export const recentCoinBaskets = (db: Executor, limit: number): Promise<FundingTrialRow[]> =>
  recentRows(db, isBasket, limit);
export const coinBasket = (db: Executor, id: string): Promise<FundingTrialRow | undefined> => oneRow(db, isBasket, id);

/** And for Ichimoku on many coins. */
export const openIchimokuTrials = (db: Executor): Promise<FundingTrialRow[]> => openRows(db, isIchimoku);
export const recentIchimokuTrials = (db: Executor, limit: number): Promise<FundingTrialRow[]> =>
  recentRows(db, isIchimoku, limit);
export const ichimokuTrial = (db: Executor, id: string): Promise<FundingTrialRow | undefined> =>
  oneRow(db, isIchimoku, id);

export interface FundingEquityRow {
  readonly trialId: string;
  readonly at: Date;
  readonly equity: string;
}

/** The curves of some trials, oldest first. */
export function fundingTrialCurves(db: Executor, ids: readonly string[]): Promise<FundingEquityRow[]> {
  if (ids.length === 0) return Promise.resolve([]);
  return db
    .select()
    .from(fundingTrialEquity)
    .where(inArray(fundingTrialEquity.trialId, [...ids]))
    .orderBy(asc(fundingTrialEquity.at));
}

export interface FundingEventRow {
  readonly id: string;
  readonly at: Date;
  readonly kind: string;
  readonly message: string;
}

export function fundingTrialLog(db: Executor, id: string, limit: number): Promise<FundingEventRow[]> {
  const e = fundingTrialEvents;
  return db
    .select({ id: e.id, at: e.at, kind: e.kind, message: e.message })
    .from(e)
    .where(eq(e.trialId, id))
    .orderBy(desc(e.at), desc(e.id))
    .limit(limit);
}

const fundingOf = (venues: readonly string[], since: Date, until: Date) =>
  and(
    eq(marketMetrics.metric, 'funding'),
    inArray(marketMetrics.venue, [...venues]),
    gt(marketMetrics.ts, since),
    lte(marketMetrics.ts, until),
  );

export interface FundingMeanRow {
  readonly venue: string;
  readonly coin: string;
  readonly rate: string;
  readonly hours: number;
}

/** The mean hourly funding of every coin on some venues, over the hours after `since`. */
export async function meanFunding(
  db: Executor,
  venues: readonly string[],
  since: Date,
  until: Date,
): Promise<FundingMeanRow[]> {
  const m = marketMetrics;
  return db
    .select({
      venue: m.venue,
      coin: m.subject,
      rate: sql<string>`avg(${m.value})::text`,
      hours: sql<number>`count(*)::int`,
    })
    .from(m)
    .where(fundingOf(venues, since, until))
    .groupBy(m.venue, m.subject);
}

export interface FundingHourRow {
  readonly venue: string;
  readonly coin: string;
  readonly hour: Date;
  readonly rate: string;
}

/** The funding of some coins hour by hour, for the hours after `since`. */
export async function hourlyFunding(
  db: Executor,
  venues: readonly string[],
  coins: readonly string[],
  since: Date,
  until: Date,
): Promise<FundingHourRow[]> {
  if (venues.length === 0 || coins.length === 0) return [];
  const m = marketMetrics;
  return db
    .select({ venue: m.venue, coin: m.subject, hour: m.ts, rate: m.value })
    .from(m)
    .where(and(fundingOf(venues, since, until), inArray(m.subject, [...coins])));
}

/** Keeps a simulated pair of limit orders, waiting. */
export function postLimitProbe(db: Executor, id: string, at: Date, posted: unknown): Promise<boolean> {
  return written(
    db,
    sql`app.post_limit_probe(${id}::uuid, ${at.toISOString()}::timestamptz, ${JSON.stringify(posted)}::jsonb)`,
  );
}

/** What became of it, once; null when that cannot be known any more. */
export function settleLimitProbe(db: Executor, id: string, outcome: unknown): Promise<boolean> {
  const payload = outcome === null ? null : JSON.stringify(outcome);
  return written(db, sql`app.settle_limit_probe(${id}::uuid, ${payload}::jsonb)`);
}

export interface WaitingLimitProbe {
  readonly id: string;
  readonly postedAt: Date;
  readonly posted: unknown;
}

export function waitingLimitProbes(db: Executor): Promise<WaitingLimitProbe[]> {
  const p = fundingLimitProbes;
  return db
    .select({ id: p.id, postedAt: p.postedAt, posted: p.posted })
    .from(p)
    .where(isNull(p.settledAt))
    .orderBy(asc(p.postedAt));
}

/** The probes posted after `since` that are over; without an outcome when it could not be known. */
export function settledLimitProbes(db: Executor, since: Date): Promise<{ posted: unknown; outcome: unknown }[]> {
  const p = fundingLimitProbes;
  return db
    .select({ posted: p.posted, outcome: p.outcome })
    .from(p)
    .where(and(gt(p.postedAt, since), isNotNull(p.settledAt)));
}
