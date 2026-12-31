import {
  marketFiguresBetween,
  marketSumsBetween,
  positioningBetween,
  signalObservations,
  type Database,
  type MarketFigureRow,
  type MarketSumRow,
  type PositioningSidesRow,
  type SignalObservationRow,
} from '@defigents/db';
import { and, asc, eq, gte } from 'drizzle-orm';
import { schema } from '@defigents/db';

const { marketMetrics } = schema;

export type MetricRow = MarketFigureRow;

/**
 * Market context reads (ADR 0034, SM-2c/2d): global tables written by the worker, readable by the
 * app role. Nothing here belongs to a workspace.
 */
export class MarketRepository {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  /** The newest figure of every series measured between `since` and `at`. */
  latestBetween(since: Date, at: Date): Promise<MetricRow[]> {
    return marketFiguresBetween(this.#db, since, at);
  }

  /** Each series of these metrics added up between `since` and `at` (SM-2h: liquidations). */
  sumsBetween(metrics: readonly string[], since: Date, at: Date): Promise<MarketSumRow[]> {
    return marketSumsBetween(this.#db, metrics, since, at);
  }

  /** One series since `since`, oldest first; without a subject, the ones of every subject. */
  series(venue: string, metric: string, subject: string | undefined, since: Date): Promise<MetricRow[]> {
    const m = marketMetrics;
    return this.#db
      .select({
        venue: m.venue,
        metric: m.metric,
        subject: m.subject,
        ts: m.ts,
        value: m.value,
        updatedAt: m.updatedAt,
      })
      .from(m)
      .where(
        and(
          eq(m.metric, metric),
          subject === undefined ? undefined : eq(m.subject, subject),
          eq(m.venue, venue),
          gte(m.ts, since),
        ),
      )
      .orderBy(asc(m.ts));
  }

  /** The best traders' sides per coin at the newest positioning reading between `since` and `at`. */
  positioning(since: Date, at: Date): Promise<PositioningSidesRow[]> {
    return positioningBetween(this.#db, since, at);
  }

  /** The signals recorded since a day (`YYYY-MM-DD`), with the prices after them. */
  observations(since: string): Promise<SignalObservationRow[]> {
    return signalObservations(this.#db, since);
  }
}
