import { and, desc, eq, gte, inArray, lte, max, sql, sum } from 'drizzle-orm';
import type { Database, Transaction } from './client.ts';
import { marketMetrics, marketSignals } from './schema/global.ts';
import { positioningHistory } from './schema/smart-money.ts';

/**
 * Reads and writes of the market context (ADR 0034) and of the market signals (SM-2d), shared by the
 * worker and the API. Global tables: nothing here belongs to a workspace.
 */
type Executor = Database | Transaction;

export interface MarketFigureRow {
  readonly venue: string;
  readonly metric: string;
  readonly subject: string;
  readonly ts: Date;
  readonly value: string;
  readonly updatedAt: Date;
}

/** The newest figure of every series measured between `since` and `at`. */
export function marketFiguresBetween(db: Executor, since: Date, at: Date): Promise<MarketFigureRow[]> {
  const m = marketMetrics;
  return db
    .selectDistinctOn([m.metric, m.subject, m.venue], {
      venue: m.venue,
      metric: m.metric,
      subject: m.subject,
      ts: m.ts,
      value: m.value,
      updatedAt: m.updatedAt,
    })
    .from(m)
    .where(and(gte(m.ts, since), lte(m.ts, at)))
    .orderBy(m.metric, m.subject, m.venue, desc(m.ts));
}

/** A series added up between `since` and `at` (both included). */
export interface MarketSumRow {
  readonly venue: string;
  readonly metric: string;
  readonly subject: string;
  readonly value: string;
}

/** The sum of each series of these metrics measured between `since` and `at` (SM-2h: liquidations). */
export async function marketSumsBetween(
  db: Executor,
  metrics: readonly string[],
  since: Date,
  at: Date,
): Promise<MarketSumRow[]> {
  if (metrics.length === 0) return [];
  const m = marketMetrics;
  const rows = await db
    .select({ venue: m.venue, metric: m.metric, subject: m.subject, value: sum(m.value) })
    .from(m)
    .where(and(inArray(m.metric, [...metrics]), gte(m.ts, since), lte(m.ts, at)))
    .groupBy(m.metric, m.subject, m.venue);
  return rows.flatMap((r) => (r.value === null ? [] : [{ ...r, value: r.value }]));
}

export interface PositioningSidesRow {
  readonly asset: string;
  readonly longs: number;
  readonly shorts: number;
  readonly longUsd: string;
  readonly shortUsd: string;
  readonly traders: number;
  readonly ts: Date;
}

/** The best traders' sides per coin at the newest positioning reading between `since` and `at`. */
export async function positioningBetween(db: Executor, since: Date, at: Date): Promise<PositioningSidesRow[]> {
  const p = positioningHistory;
  const top = and(eq(p.cohort, 'top'), gte(p.ts, since), lte(p.ts, at));
  const [latest] = await db
    .select({ ts: max(p.ts) })
    .from(p)
    .where(top);
  const ts = latest?.ts;
  if (!ts) return [];
  return db
    .select({
      asset: p.asset,
      longs: p.longs,
      shorts: p.shorts,
      longUsd: p.longUsd,
      shortUsd: p.shortUsd,
      traders: p.traders,
      ts: p.ts,
    })
    .from(p)
    .where(and(eq(p.cohort, 'top'), eq(p.ts, ts)));
}

export interface MarketSignalRecord {
  readonly kind: string;
  readonly subject: string;
  readonly direction: 'up' | 'down';
  readonly price: string;
  readonly facts: Readonly<Record<string, string>>;
  readonly at: Date;
}

/** Records the signals of a reading; one per rule, coin and day (the first wins). Returns rows written. */
export async function recordMarketSignals(db: Executor, signals: readonly MarketSignalRecord[]): Promise<number> {
  if (signals.length === 0) return 0;
  const payload = signals.map((s) => ({ ...s, at: s.at.toISOString() }));
  const result = await db.execute<{ written: number }>(
    sql`select app.record_market_signals(${JSON.stringify(payload)}::jsonb) as written`,
  );
  return result.rows[0]?.written ?? 0;
}

export interface SignalObservationRow {
  readonly kind: string;
  readonly subject: string;
  readonly direction: string;
  readonly detectedAt: Date;
  readonly price: string;
  readonly after1d: string | null;
  readonly after3d: string | null;
  readonly after7d: string | null;
}

/**
 * Every signal since `since` with the coin's Hyperliquid price 1, 3 and 7 days later: the first one
 * within 3 hours of that moment, null before it. The prices are read once and joined by their hour:
 * looking each one up opened every chunk of the series for every signal.
 */
export function signalObservations(db: Executor, since: string): Promise<SignalObservationRow[]> {
  const s = marketSignals;
  const m = marketMetrics;
  const moment = sql`o.detected_at + make_interval(days => h.days)`;
  const later = sql`(
    select f.kind, f.subject, f.day,
           max(f.value) filter (where f.days = 1)::text as after1d,
           max(f.value) filter (where f.days = 3)::text as after3d,
           max(f.value) filter (where f.days = 7)::text as after7d
      from (
        select distinct on (o.kind, o.subject, o.day, h.days) o.kind, o.subject, o.day, h.days, p.value
          from ${s} o
         cross join (values (1), (3), (7)) h(days)
         cross join generate_series(0, 3) as i(hours)
          join (
            select ${m.subject}, ${m.ts}, ${m.value} from ${m}
             where ${m.venue} = 'hyperliquid' and ${m.metric} = 'price' and ${m.ts} >= ${since}::date
          ) p on p.subject = o.subject
             and p.ts = date_trunc('hour', o.detected_at) + make_interval(days => h.days, hours => i.hours)
         where o.day >= ${since}::date and p.ts >= ${moment} and p.ts < ${moment} + interval '3 hours'
         order by o.kind, o.subject, o.day, h.days, p.ts
      ) f
     group by f.kind, f.subject, f.day
  ) later`;
  return db
    .select({
      kind: s.kind,
      subject: s.subject,
      direction: s.direction,
      detectedAt: s.detectedAt,
      price: s.price,
      after1d: sql<string | null>`later.after1d`,
      after3d: sql<string | null>`later.after3d`,
      after7d: sql<string | null>`later.after7d`,
    })
    .from(s)
    .leftJoin(later, sql`later.kind = ${s.kind} and later.subject = ${s.subject} and later.day = ${s.day}`)
    .where(gte(s.day, since));
}
