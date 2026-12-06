import { schema, type Database } from '@defigents/db';
import { and, asc, desc, eq, gte, lte, max } from 'drizzle-orm';

const { candidatePositions, positioningHistory, traderCandidates } = schema;

const TOP = 'top';

export type HistoryRow = typeof positioningHistory.$inferSelect;
export type CandidatePositionRow = typeof candidatePositions.$inferSelect & { displayName: string | null };

/** One reading of the best candidates: its hour, how many were read, and the coins they held. */
export interface PositioningReading {
  readonly ts: Date;
  readonly traders: number;
  readonly rows: readonly HistoryRow[];
}

/**
 * Positioning reads (ADR 0033, SM-2b): global tables written by the worker, readable by the app
 * role. Nothing here belongs to a workspace.
 */
export class PositioningRepository {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  /** Open positions of the best candidates, on one coin or on all, the largest first. */
  topPositions(asset?: string): Promise<CandidatePositionRow[]> {
    return this.#db
      .select({
        address: candidatePositions.address,
        asset: candidatePositions.asset,
        side: candidatePositions.side,
        size: candidatePositions.size,
        entryPrice: candidatePositions.entryPrice,
        value: candidatePositions.value,
        unrealizedPnl: candidatePositions.unrealizedPnl,
        leverage: candidatePositions.leverage,
        accountValue: candidatePositions.accountValue,
        readAt: candidatePositions.readAt,
        displayName: traderCandidates.displayName,
      })
      .from(candidatePositions)
      .leftJoin(traderCandidates, eq(traderCandidates.address, candidatePositions.address))
      .where(asset === undefined ? undefined : eq(candidatePositions.asset, asset))
      .orderBy(desc(candidatePositions.value));
  }

  /** The newest reading at or before `at` and not older than `since`; null without one. */
  async readingBetween(since: Date, at: Date): Promise<PositioningReading | null> {
    const [latest] = await this.#db
      .select({ ts: max(positioningHistory.ts) })
      .from(positioningHistory)
      .where(
        and(eq(positioningHistory.cohort, TOP), gte(positioningHistory.ts, since), lte(positioningHistory.ts, at)),
      );
    const ts = latest?.ts;
    if (!ts) return null;
    const rows = await this.#db
      .select()
      .from(positioningHistory)
      .where(and(eq(positioningHistory.cohort, TOP), eq(positioningHistory.ts, ts)));
    return { ts, traders: rows[0]?.traders ?? 0, rows };
  }

  /** One coin's readings since `since`, oldest first. */
  coinHistory(asset: string, since: Date): Promise<HistoryRow[]> {
    return this.#db
      .select()
      .from(positioningHistory)
      .where(
        and(eq(positioningHistory.cohort, TOP), eq(positioningHistory.asset, asset), gte(positioningHistory.ts, since)),
      )
      .orderBy(asc(positioningHistory.ts));
  }
}
