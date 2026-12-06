import {
  analysisOrder,
  analyzeCurve,
  analyzeExposure,
  analyzeStyle,
  isTraderCandidate,
  perpMoves,
  POSITIONING_COHORT,
  positioningOf,
  STYLE_WINDOW_DAYS,
  type LeaderboardEntry,
  type PerpAccount,
  type PerpAccountReader,
  type TraderAddress,
  type TraderLeaderboardProvider,
} from '@defigents/core';
import type { CandidateAnalysisRecord, TraderCandidateRecord } from '@defigents/db';
import type { Clock } from '@defigents/providers';
import { errorText } from '../log.ts';
import type { FollowedState, SmartMoneyStore } from '../smart-money-store.ts';

/**
 * Smart money jobs (ADR 0032): the followed addresses read on a schedule, and the discovery
 * (leaderboard and analysis of the candidates). Each address on its own: one failure is recorded
 * and the others go on; the job still fails at the end, so the admin page shows it.
 */

const DAY_MS = 86_400_000;
/** On the first reading (or after a long pause) the moves of the last week are shown. */
export const FIRST_MOVES_DAYS = 7;
/** Candidates given the full analysis each day. */
export const ANALYZED_CANDIDATES = 300;
/** An analysis is redone after this long. */
export const ANALYSIS_MAX_AGE_MS = 20 * 3_600_000;

export interface SmartMoneyDependencies {
  readonly store: SmartMoneyStore;
  readonly reader: PerpAccountReader;
  readonly clock: Clock;
}

/** Runs `read` for each address; returns how many worked, or throws the first failure after all ran. */
export async function eachAddress<T extends { readonly address: TraderAddress }>(
  items: readonly T[],
  read: (item: T) => Promise<void>,
  recordError: (address: TraderAddress, error: string) => Promise<void>,
): Promise<number> {
  let done = 0;
  let firstFailure: Error | undefined;
  for (const item of items) {
    try {
      await read(item);
      done++;
    } catch (error) {
      firstFailure ??= error instanceof Error ? error : new Error(errorText(error));
      // Best effort: the failure of the job is what matters.
      await recordError(item.address, errorText(error)).catch(() => undefined);
    }
  }
  if (firstFailure !== undefined) throw firstFailure;
  return done;
}

/** Open positions and account value of every followed address. */
export async function readFollowedPositions(deps: SmartMoneyDependencies): Promise<number> {
  const followed = await deps.store.followed();
  return eachAddress(
    followed,
    async ({ address }) => {
      await deps.store.saveAccount(await deps.reader.account(address));
    },
    (address, error) => deps.store.recordError(address, error),
  );
}

/** Where to read fills from: the stored cursor, never more than a week back. */
export function fillsStart(state: FollowedState, now: Date): Date {
  const floor = now.getTime() - FIRST_MOVES_DAYS * DAY_MS;
  return new Date(Math.max(state.fillsCursor?.getTime() ?? floor, floor));
}

/** New fills of every followed address, stored as moves; returns the moves written. */
export async function readFollowedFills(deps: SmartMoneyDependencies): Promise<number> {
  const followed = await deps.store.followed();
  let written = 0;
  await eachAddress(
    followed,
    async (state) => {
      const page = await deps.reader.fills(state.address, fillsStart(state, new Date(deps.clock.now())));
      const last = page.fills.at(-1);
      // Just after the last fill (the venue's start time is inclusive); a truncated page goes on
      // from there at the next round.
      const cursor = last ? new Date(last.time.getTime() + 1) : null;
      written += await deps.store.saveMoves(state.address, perpMoves(page.fills), cursor);
    },
    (address, error) => deps.store.recordError(address, error),
  );
  return written;
}

/** Account curves of every followed address. */
export async function readFollowedCurves(deps: SmartMoneyDependencies): Promise<number> {
  const followed = await deps.store.followed();
  return eachAddress(
    followed,
    async ({ address }) => {
      await deps.store.saveCurves(address, await deps.reader.curves(address));
    },
    (address, error) => deps.store.recordError(address, error),
  );
}

export interface DiscoveryDependencies extends SmartMoneyDependencies {
  readonly leaderboard: TraderLeaderboardProvider;
}

function candidateRecord(entry: LeaderboardEntry, rank: number | undefined): TraderCandidateRecord {
  const { day, week, month, allTime } = entry.windows;
  return {
    address: entry.address,
    displayName: entry.displayName ?? null,
    accountValue: entry.accountValue,
    pnlDay: day.pnl,
    roiDay: day.roi,
    pnlWeek: week.pnl,
    roiWeek: week.roi,
    pnlMonth: month.pnl,
    roiMonth: month.roi,
    volumeMonth: month.volume,
    pnlAllTime: allTime.pnl,
    roiAllTime: allTime.roi,
    volumeAllTime: allTime.volume,
    analysisRank: rank !== undefined && rank < ANALYZED_CANDIDATES ? rank : null,
  };
}

/** Today's leaderboard, filtered into the candidates; returns how many were kept. */
export async function refreshCandidates(deps: DiscoveryDependencies): Promise<number> {
  const entries = (await deps.leaderboard.leaderboard()).filter(isTraderCandidate);
  if (entries.length === 0) return 0;
  const rank = new Map(analysisOrder(entries).map((address, i) => [address, i] as const));
  return deps.store.replaceCandidates(entries.map((e) => candidateRecord(e, rank.get(e.address))));
}

const twoPlaces = (value: number | undefined): string | null => (value === undefined ? null : value.toFixed(2));

/** Everything the lenses show about one trader: curve, positions and a week of fills. */
export async function analyzeTrader(
  reader: PerpAccountReader,
  address: TraderAddress,
  now: Date,
): Promise<CandidateAnalysisRecord> {
  const account = await reader.account(address);
  const curves = await reader.curves(address);
  const fills = await reader.fills(address, new Date(now.getTime() - STYLE_WINDOW_DAYS * DAY_MS));
  const curve = analyzeCurve(curves.allTime, now);
  const exposure = analyzeExposure(account);
  const style = analyzeStyle(fills, STYLE_WINDOW_DAYS, account.positions.length);
  return {
    positiveFortnights: curve.positiveFortnights,
    fortnights: curve.fortnights,
    return30d: curve.return30d ?? null,
    return90d: curve.return90d ?? null,
    maxDrawdown: curve.maxDrawdown ?? null,
    direction: exposure.direction,
    leverage: exposure.leverage ?? null,
    openPositions: account.positions.length,
    style: style.style,
    fillsPerDay: style.fillsPerDay.toFixed(2),
    medianHoldHours: twoPlaces(style.medianHoldHours),
    makerShare: style.makerShare ?? null,
  };
}

/** The next few candidates due for an analysis; returns how many were analysed. */
export async function analyzeCandidates(deps: SmartMoneyDependencies, batch: number): Promise<number> {
  const now = new Date(deps.clock.now());
  const due = await deps.store.candidatesToAnalyze(batch, new Date(now.getTime() - ANALYSIS_MAX_AGE_MS));
  return eachAddress(
    due.map((address) => ({ address })),
    async ({ address }) => {
      await deps.store.saveAnalysis(address, await analyzeTrader(deps.reader, address, now));
    },
    (address, error) => deps.store.recordAnalysisError(address, error),
  );
}

/**
 * Open positions of the best analysed candidates and how they are positioned on each coin (SM-2b,
 * ADR 0033). What could be read is saved even when some addresses fail; the job still fails then,
 * so the admin page shows it. Returns the accounts read.
 */
export async function readTopPositioning(deps: SmartMoneyDependencies): Promise<number> {
  const cohort = await deps.store.positioningCohort(POSITIONING_COHORT);
  if (cohort.length === 0) return 0;
  const accounts: PerpAccount[] = [];
  let firstFailure: Error | undefined;
  for (const address of cohort) {
    try {
      accounts.push(await deps.reader.account(address));
    } catch (error) {
      firstFailure ??= error instanceof Error ? error : new Error(errorText(error));
    }
  }
  if (accounts.length > 0) {
    const held = accounts.flatMap((a) => a.positions.map((p) => ({ ...p, address: a.address })));
    await deps.store.savePositioning(new Date(deps.clock.now()), accounts, positioningOf(held));
  }
  if (firstFailure !== undefined) throw firstFailure;
  return accounts.length;
}
