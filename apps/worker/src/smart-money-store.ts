import {
  CURVE_WINDOWS,
  HIDDEN_TRADER_STYLES,
  traderAddress,
  type CoinPositioning,
  type PerpAccount,
  type PerpCurves,
  type PerpMove,
  type TraderAddress,
} from '@defigents/core';
import {
  recordCandidateError,
  recordPerpMoves,
  recordPositioning,
  recordTrackerError,
  replaceCandidatePositions,
  replaceTraderCandidates,
  saveCandidateAnalysis,
  savePerpAccount,
  savePerpCurves,
  schema,
  trackedFollowed,
  type CandidateAnalysisRecord,
  type Database,
  type TraderCandidateRecord,
} from '@defigents/db';
import { and, asc, desc, eq, inArray, isNotNull, isNull, lt, notInArray, or, sql } from 'drizzle-orm';

/** Where the reading of a followed address is. */
export interface FollowedState {
  readonly address: TraderAddress;
  /** Fills are read again from here; null before the first reading. */
  readonly fillsCursor: Date | null;
}

/** What the smart money jobs need from storage (ADR 0032); tests use an in-memory one. */
export interface SmartMoneyStore {
  /** Addresses at least one workspace follows. */
  followed(): Promise<FollowedState[]>;
  saveAccount(account: PerpAccount): Promise<void>;
  /** New moves and the time to read fills from next time (null keeps the stored one). */
  saveMoves(address: TraderAddress, moves: readonly PerpMove[], cursor: Date | null): Promise<number>;
  saveCurves(address: TraderAddress, curves: PerpCurves): Promise<void>;
  recordError(address: TraderAddress, error: string): Promise<void>;
  replaceCandidates(candidates: readonly TraderCandidateRecord[]): Promise<number>;
  /** Hyperliquid traders a provider labels smart money (Nansen), in its order. */
  labelledTraders(): Promise<TraderAddress[]>;
  /** Candidates in the analysis order, never analysed or analysed before `staleBefore`. */
  candidatesToAnalyze(limit: number, staleBefore: Date): Promise<TraderAddress[]>;
  saveAnalysis(address: TraderAddress, analysis: CandidateAnalysisRecord): Promise<void>;
  recordAnalysisError(address: TraderAddress, error: string): Promise<void>;
  /** The best analysed candidates, in the steady ranking's order, without bots and the like. */
  positioningCohort(limit: number): Promise<TraderAddress[]>;
  /** The cohort's accounts as read now and their positioning per coin, for the hour of `at`. */
  savePositioning(at: Date, accounts: readonly PerpAccount[], coins: readonly CoinPositioning[]): Promise<void>;
}

/** Curves as stored: `[[ms, accountValue, pnl], ...]` per window. */
function storedCurves(curves: PerpCurves): Record<string, [number, string, string][]> {
  return Object.fromEntries(
    CURVE_WINDOWS.map((w) => [w, curves[w].map((p) => [p.time.getTime(), p.accountValue, p.pnl])]),
  );
}

/** SmartMoneyStore on Postgres: global tables, written through the definer functions. */
export class PostgresSmartMoneyStore implements SmartMoneyStore {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  async followed(): Promise<FollowedState[]> {
    const addresses = await trackedFollowed(this.#db);
    if (addresses.length === 0) return [];
    const { trackedAddresses: t } = schema;
    const rows = await this.#db
      .select({ address: t.address, fillsCursor: t.fillsCursor })
      .from(t)
      .where(inArray(t.address, addresses));
    return rows.map((r) => ({ address: traderAddress(r.address), fillsCursor: r.fillsCursor }));
  }

  async saveAccount(account: PerpAccount): Promise<void> {
    await savePerpAccount(
      this.#db,
      account.address,
      account.accountValue,
      account.positions.map((p) => ({
        asset: p.asset,
        side: p.side,
        size: p.size,
        entryPrice: p.entryPrice ?? null,
        value: p.value,
        unrealizedPnl: p.unrealizedPnl,
        leverage: p.leverage === undefined ? null : String(p.leverage),
        liquidationPrice: p.liquidationPrice ?? null,
      })),
    );
  }

  saveMoves(address: TraderAddress, moves: readonly PerpMove[], cursor: Date | null): Promise<number> {
    const records = moves.map((m) => ({
      ts: m.time,
      ref: m.orderId,
      kind: m.kind,
      asset: m.asset,
      side: m.side,
      quantity: m.size,
      price: m.price,
      valueUsd: m.value,
      positionAfter: m.positionAfter,
      realizedPnl: m.realizedPnl,
      fee: m.fee,
      hash: m.hash,
    }));
    return recordPerpMoves(this.#db, address, records, cursor);
  }

  async saveCurves(address: TraderAddress, curves: PerpCurves): Promise<void> {
    await savePerpCurves(
      this.#db,
      address,
      storedCurves(curves),
      curves.week.at(-1)?.pnl ?? null,
      curves.month.at(-1)?.pnl ?? null,
    );
  }

  recordError(address: TraderAddress, error: string): Promise<void> {
    return recordTrackerError(this.#db, address, error);
  }

  replaceCandidates(candidates: readonly TraderCandidateRecord[]): Promise<number> {
    return replaceTraderCandidates(this.#db, candidates);
  }

  async labelledTraders(): Promise<TraderAddress[]> {
    const { smartMoneyLists: s } = schema;
    const rows = await this.#db
      .select({ address: s.address })
      .from(s)
      .where(eq(s.scope, 'hyperliquid'))
      .orderBy(asc(s.rank), asc(s.source));
    return rows.map((r) => traderAddress(r.address));
  }

  async candidatesToAnalyze(limit: number, staleBefore: Date): Promise<TraderAddress[]> {
    const { traderCandidates: c } = schema;
    const rows = await this.#db
      .select({ address: c.address })
      .from(c)
      .where(and(isNotNull(c.analysisRank), or(isNull(c.analyzedAt), lt(c.analyzedAt, staleBefore))))
      .orderBy(sql`${c.analyzedAt} ASC NULLS FIRST`, asc(c.analysisRank))
      .limit(limit);
    return rows.map((r) => traderAddress(r.address));
  }

  saveAnalysis(address: TraderAddress, analysis: CandidateAnalysisRecord): Promise<void> {
    return saveCandidateAnalysis(this.#db, address, analysis);
  }

  recordAnalysisError(address: TraderAddress, error: string): Promise<void> {
    return recordCandidateError(this.#db, address, error);
  }

  async positioningCohort(limit: number): Promise<TraderAddress[]> {
    const { traderCandidates: c } = schema;
    const rows = await this.#db
      .select({ address: c.address })
      .from(c)
      .where(and(isNotNull(c.positiveFortnights), or(isNull(c.style), notInArray(c.style, [...HIDDEN_TRADER_STYLES]))))
      .orderBy(
        desc(c.positiveFortnights),
        sql`${c.maxDrawdown} ASC NULLS LAST`,
        sql`${c.return90d} DESC NULLS LAST`,
        asc(c.address),
      )
      .limit(limit);
    return rows.map((r) => traderAddress(r.address));
  }

  async savePositioning(at: Date, accounts: readonly PerpAccount[], coins: readonly CoinPositioning[]): Promise<void> {
    const positions = accounts.flatMap((account) =>
      account.positions.map((p) => ({
        address: account.address,
        asset: p.asset,
        side: p.side,
        size: p.size,
        entryPrice: p.entryPrice ?? null,
        value: p.value,
        unrealizedPnl: p.unrealizedPnl,
        leverage: p.leverage === undefined ? null : String(p.leverage),
        accountValue: account.accountValue,
      })),
    );
    await this.#db.transaction(async (tx) => {
      await replaceCandidatePositions(tx, positions);
      await recordPositioning(tx, at, 'top', accounts.length, coins);
    });
  }
}
