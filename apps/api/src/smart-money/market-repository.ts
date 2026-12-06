import { schema, type Database } from '@defigents/db';
import { and, asc, desc, eq, gte, lte } from 'drizzle-orm';

const { marketMetrics } = schema;

export interface MetricRow {
  readonly venue: string;
  readonly metric: string;
  readonly subject: string;
  readonly ts: Date;
  readonly value: string;
  readonly updatedAt: Date;
}

const COLUMNS = {
  venue: marketMetrics.venue,
  metric: marketMetrics.metric,
  subject: marketMetrics.subject,
  ts: marketMetrics.ts,
  value: marketMetrics.value,
  updatedAt: marketMetrics.updatedAt,
};

/**
 * Market context reads (ADR 0034, SM-2c): a global hypertable written by the worker, readable by
 * the app role. Nothing here belongs to a workspace.
 */
export class MarketRepository {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  /** The newest figure of every series measured between `since` and `at`. */
  latestBetween(since: Date, at: Date): Promise<MetricRow[]> {
    return this.#db
      .selectDistinctOn([marketMetrics.metric, marketMetrics.subject, marketMetrics.venue], COLUMNS)
      .from(marketMetrics)
      .where(and(gte(marketMetrics.ts, since), lte(marketMetrics.ts, at)))
      .orderBy(marketMetrics.metric, marketMetrics.subject, marketMetrics.venue, desc(marketMetrics.ts));
  }

  /** One series since `since`, oldest first. */
  series(venue: string, metric: string, subject: string, since: Date): Promise<MetricRow[]> {
    return this.#db
      .select(COLUMNS)
      .from(marketMetrics)
      .where(
        and(
          eq(marketMetrics.metric, metric),
          eq(marketMetrics.subject, subject),
          eq(marketMetrics.venue, venue),
          gte(marketMetrics.ts, since),
        ),
      )
      .orderBy(asc(marketMetrics.ts));
  }
}
