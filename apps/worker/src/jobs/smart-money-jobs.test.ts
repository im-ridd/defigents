import {
  decimal,
  HYPERLIQUID,
  perpAssetId,
  traderAddress,
  type CoinPositioning,
  type CurvePoint,
  type LeaderboardEntry,
  type PerpAccount,
  type PerpAccountReader,
  type PerpCurves,
  type PerpFill,
  type PerpFillPage,
  type PerpMove,
  type PerpVault,
  type TraderAddress,
  type WindowStats,
} from '@defigents/core';
import type { CandidateAnalysisRecord, TraderCandidateRecord } from '@defigents/db';
import { DISCOVERY_QUEUE, FOLLOWED_EVM_QUEUE, SMART_MONEY_JOB } from '@defigents/jobs';
import { ManualClock } from '@defigents/providers/testing';
import { describe, expect, it } from 'vitest';
import { createSmartMoneyProcessor, smartMoneySchedules } from '../smart-money.ts';
import type { FollowedState, SmartMoneyStore } from '../smart-money-store.ts';
import type { FollowedEvmDependencies } from './followed-evm-jobs.ts';
import {
  analyzeCandidates,
  FIRST_MOVES_DAYS,
  fillsStart,
  readFollowedCurves,
  readFollowedFills,
  readFollowedPositions,
  readTopPositioning,
  refreshCandidates,
} from './smart-money-jobs.ts';

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 5, 12);
const BTC = perpAssetId(HYPERLIQUID, 'BTC');
const A = traderAddress('0x' + 'a'.repeat(40));
const B = traderAddress('0x' + 'b'.repeat(40));
const C = traderAddress('0x' + 'c'.repeat(40));
const D = traderAddress('0x' + 'd'.repeat(40));

/** In-memory store recording what the jobs write. */
class MemoryStore implements SmartMoneyStore {
  states: FollowedState[] = [];
  accounts: PerpAccount[] = [];
  moves: { address: TraderAddress; moves: readonly PerpMove[]; cursor: Date | null }[] = [];
  curves: TraderAddress[] = [];
  errors: [TraderAddress, string][] = [];
  candidates: readonly TraderCandidateRecord[] = [];
  due: TraderAddress[] = [];
  labelled: TraderAddress[] = [];
  analyses = new Map<TraderAddress, CandidateAnalysisRecord>();
  analysisErrors: TraderAddress[] = [];
  cohort: TraderAddress[] = [];
  positioning: { at: Date; accounts: readonly PerpAccount[]; coins: readonly CoinPositioning[] }[] = [];

  followed(): Promise<FollowedState[]> {
    return Promise.resolve(this.states);
  }
  saveAccount(account: PerpAccount): Promise<void> {
    this.accounts.push(account);
    return Promise.resolve();
  }
  saveMoves(address: TraderAddress, moves: readonly PerpMove[], cursor: Date | null): Promise<number> {
    this.moves.push({ address, moves, cursor });
    return Promise.resolve(moves.length);
  }
  saveCurves(address: TraderAddress): Promise<void> {
    this.curves.push(address);
    return Promise.resolve();
  }
  recordError(address: TraderAddress, error: string): Promise<void> {
    this.errors.push([address, error]);
    return Promise.resolve();
  }
  replaceCandidates(candidates: readonly TraderCandidateRecord[]): Promise<number> {
    this.candidates = candidates;
    return Promise.resolve(candidates.length);
  }
  labelledTraders(): Promise<TraderAddress[]> {
    return Promise.resolve(this.labelled);
  }
  candidatesToAnalyze(limit: number): Promise<TraderAddress[]> {
    return Promise.resolve(this.due.slice(0, limit));
  }
  saveAnalysis(address: TraderAddress, analysis: CandidateAnalysisRecord): Promise<void> {
    this.analyses.set(address, analysis);
    return Promise.resolve();
  }
  recordAnalysisError(address: TraderAddress): Promise<void> {
    this.analysisErrors.push(address);
    return Promise.resolve();
  }
  positioningCohort(limit: number): Promise<TraderAddress[]> {
    return Promise.resolve(this.cohort.slice(0, limit));
  }
  savePositioning(at: Date, accounts: readonly PerpAccount[], coins: readonly CoinPositioning[]): Promise<void> {
    this.positioning.push({ at, accounts, coins });
    return Promise.resolve();
  }
}

function fill(time: number, orderId: string, startPosition = '0'): PerpFill {
  return {
    asset: BTC,
    time: new Date(time),
    side: 'buy',
    size: decimal('1'),
    price: decimal('100'),
    startPosition: decimal(startPosition),
    closedPnl: decimal('0'),
    fee: decimal('0.05'),
    orderId,
    hash: '0x0',
    taker: true,
  };
}

function point(daysAgo: number, pnl: string): CurvePoint {
  return { time: new Date(NOW - daysAgo * DAY), accountValue: decimal('100000'), pnl: decimal(pnl) };
}

const CURVES: PerpCurves = {
  day: [],
  week: [point(7, '0'), point(0, '50')],
  month: [point(30, '0'), point(0, '500')],
  allTime: [point(90, '0'), point(30, '1000'), point(0, '11000')],
};

/** A reader serving the same account to everyone, except the addresses told to fail. */
function reader(failing: readonly TraderAddress[] = [], fills: readonly PerpFill[] = []) {
  const asked: { address: TraderAddress; since: Date }[] = [];
  const fail = (address: TraderAddress): void => {
    if (failing.includes(address)) throw new Error('venue down');
  };
  const perp: PerpAccountReader = {
    id: 'fake',
    venue: HYPERLIQUID,
    account: (address) => {
      fail(address);
      return Promise.resolve({
        venue: HYPERLIQUID,
        address,
        accountValue: decimal('100000'),
        positions: [
          {
            asset: BTC,
            side: 'long',
            size: decimal('2'),
            entryPrice: decimal('90000'),
            value: decimal('200000'),
            unrealizedPnl: decimal('100'),
            leverage: 5,
            liquidationPrice: undefined,
          },
        ],
        provenance: { source: 'fake', fetchedAt: new Date(NOW) },
      });
    },
    fills: (address, since) => {
      fail(address);
      asked.push({ address, since });
      return Promise.resolve<PerpFillPage>({ fills, truncated: false });
    },
    curves: (address) => {
      fail(address);
      return Promise.resolve(CURVES);
    },
  };
  return { perp, asked };
}

function deps(store: MemoryStore, perp: PerpAccountReader) {
  const leaderboard = { id: 'fake-board', venue: HYPERLIQUID, leaderboard: () => Promise.resolve([]) };
  const vaults = { id: 'fake-vaults', venue: HYPERLIQUID, vaults: () => Promise.resolve([]) };
  return { store, reader: perp, clock: new ManualClock(NOW), leaderboard, vaults };
}

describe('followed traders', () => {
  it('saves each account; a failing address is recorded and fails the job after the others', async () => {
    const store = new MemoryStore();
    store.states = [A, B, C].map((address) => ({ address, fillsCursor: null }));
    const { perp } = reader([B]);
    await expect(readFollowedPositions(deps(store, perp))).rejects.toThrow('venue down');
    expect(store.accounts.map((a) => a.address)).toEqual([A, C]);
    expect(store.errors).toEqual([[B, 'Error: venue down']]);
  });

  it('reads fills from the cursor, never more than a week back', () => {
    const now = new Date(NOW);
    const floor = NOW - FIRST_MOVES_DAYS * DAY;
    expect(fillsStart({ address: A, fillsCursor: null }, now).getTime()).toBe(floor);
    expect(fillsStart({ address: A, fillsCursor: new Date(floor - DAY) }, now).getTime()).toBe(floor);
    expect(fillsStart({ address: A, fillsCursor: new Date(NOW - 60_000) }, now).getTime()).toBe(NOW - 60_000);
  });

  it('stores the fills as moves and moves the cursor just after the last one', async () => {
    const store = new MemoryStore();
    const cursor = new Date(NOW - 3_600_000);
    store.states = [{ address: A, fillsCursor: cursor }];
    const t = NOW - 600_000;
    const { perp, asked } = reader([], [fill(t, '7'), fill(t + 5, '7', '1'), fill(t + 9_000, '8', '2')]);
    expect(await readFollowedFills(deps(store, perp))).toBe(2);
    expect(asked).toEqual([{ address: A, since: cursor }]);
    expect(store.moves[0]?.cursor?.getTime()).toBe(t + 9_001);
    expect(store.moves[0]?.moves.map((m) => [m.orderId, m.kind, m.size])).toEqual([
      ['7', 'open', '2'],
      ['8', 'increase', '1'],
    ]);
  });

  it('keeps the cursor when there is nothing new', async () => {
    const store = new MemoryStore();
    store.states = [{ address: A, fillsCursor: null }];
    await readFollowedFills(deps(store, reader().perp));
    expect(store.moves).toEqual([{ address: A, moves: [], cursor: null }]);
  });

  it('saves the curves of every followed address', async () => {
    const store = new MemoryStore();
    store.states = [{ address: A, fillsCursor: null }];
    expect(await readFollowedCurves(deps(store, reader().perp))).toBe(1);
    expect(store.curves).toEqual([A]);
  });
});

function stats(pnl: string, roi: string, volume: string): WindowStats {
  return { pnl: decimal(pnl), roi: decimal(roi), volume: decimal(volume) };
}

function entry(address: TraderAddress, accountValue: string, allTimePnl: string, monthRoi: string): LeaderboardEntry {
  return {
    address,
    displayName: undefined,
    accountValue: decimal(accountValue),
    windows: {
      day: stats('1', '0.01', '10'),
      week: stats('2', '0.02', '20'),
      month: stats('3', monthRoi, '30'),
      allTime: stats(allTimePnl, '0.5', '40'),
    },
  };
}

describe('discovery', () => {
  it('keeps the big enough accounts as candidates, in the analysis order', async () => {
    const store = new MemoryStore();
    const board = [entry(A, '30000', '10', '0.01'), entry(B, '1000', '99999', '9'), entry(C, '80000', '500', '0.03')];
    const d = {
      ...deps(store, reader().perp),
      leaderboard: { id: 'board', venue: HYPERLIQUID, leaderboard: () => Promise.resolve(board) },
    };
    expect(await refreshCandidates(d)).toBe(2);
    expect(store.candidates.map((c) => [c.address, c.analysisRank, c.pnlMonth, c.volumeAllTime])).toEqual([
      [A, 1, '3', '40'],
      [C, 0, '3', '40'],
    ]);
  });

  it('marks the vaults among the candidates and analyses them first', async () => {
    const store = new MemoryStore();
    const board = [entry(A, '30000', '10', '0.01'), entry(C, '80000', '500', '0.03'), entry(D, '200000', '1', '0')];
    const vault = (address: TraderAddress, tvl: string): PerpVault => ({
      address,
      name: `Vault ${tvl}`,
      leader: B,
      tvl: decimal(tvl),
      apr: decimal('0.25'),
    });
    const d = {
      ...deps(store, reader().perp),
      leaderboard: { id: 'board', venue: HYPERLIQUID, leaderboard: () => Promise.resolve(board) },
      vaults: {
        id: 'vaults',
        venue: HYPERLIQUID,
        vaults: () => Promise.resolve([vault(D, '190000'), vault(A, '500')]),
      },
    };
    expect(await refreshCandidates(d)).toBe(3);
    expect(store.candidates.map((c) => [c.address, c.analysisRank, c.vault?.name ?? null])).toEqual([
      [A, 2, null],
      [C, 1, null],
      [D, 0, 'Vault 190000'],
    ]);
    expect(store.candidates[2]?.vault).toEqual({ name: 'Vault 190000', leader: B, tvl: '190000', apr: '0.25' });
  });

  it("analyses Nansen's traders right after the vaults", async () => {
    const store = new MemoryStore();
    store.labelled = [C];
    const board = [entry(A, '30000', '10', '0.01'), entry(C, '80000', '1', '0'), entry(D, '200000', '500', '0.03')];
    const vault: PerpVault = { address: D, name: 'Vault', leader: B, tvl: decimal('190000'), apr: decimal('0.1') };
    const d = {
      ...deps(store, reader().perp),
      leaderboard: { id: 'board', venue: HYPERLIQUID, leaderboard: () => Promise.resolve(board) },
      vaults: { id: 'vaults', venue: HYPERLIQUID, vaults: () => Promise.resolve([vault]) },
    };
    await refreshCandidates(d);
    expect(store.candidates.map((c) => [c.address, c.analysisRank])).toEqual([
      [A, 2],
      [C, 1],
      [D, 0],
    ]);
  });

  it('saves the list without vaults when they cannot be read, then fails', async () => {
    const store = new MemoryStore();
    const d = {
      ...deps(store, reader().perp),
      leaderboard: {
        id: 'board',
        venue: HYPERLIQUID,
        leaderboard: () => Promise.resolve([entry(A, '30000', '1', '0')]),
      },
      vaults: { id: 'vaults', venue: HYPERLIQUID, vaults: () => Promise.reject(new Error('too big')) },
    };
    await expect(refreshCandidates(d)).rejects.toThrow('vaults: Error: too big');
    expect(store.candidates.map((c) => [c.address, c.vault])).toEqual([[A, null]]);
  });

  it('changes nothing when the leaderboard has no candidate', async () => {
    const store = new MemoryStore();
    expect(await refreshCandidates(deps(store, reader().perp))).toBe(0);
    expect(store.candidates).toEqual([]);
  });

  it('analyses the candidates due, recording the ones that fail', async () => {
    const store = new MemoryStore();
    store.due = [A, B];
    const { perp } = reader([B], [fill(NOW - DAY, '1')]);
    await expect(analyzeCandidates(deps(store, perp), 5)).rejects.toThrow('venue down');
    expect(store.analysisErrors).toEqual([B]);
    expect(store.analyses.get(A)).toEqual({
      positiveFortnights: 2,
      fortnights: 6,
      return30d: '0.1',
      return90d: '0.11',
      maxDrawdown: '0',
      direction: 'long',
      leverage: '2',
      openPositions: 1,
      style: 'holder',
      fillsPerDay: '0.14',
      medianHoldHours: null,
      makerShare: '0',
    });
  });
});

describe('positioning', () => {
  it('reads the cohort and saves what it could read, failing the job after', async () => {
    const store = new MemoryStore();
    store.cohort = [A, B, C];
    await expect(readTopPositioning(deps(store, reader([B]).perp))).rejects.toThrow('venue down');
    const [saved] = store.positioning;
    expect(saved?.at).toEqual(new Date(NOW));
    expect(saved?.accounts.map((a) => a.address)).toEqual([A, C]);
    expect(saved?.coins).toEqual([{ asset: BTC, longs: 2, shorts: 0, longUsd: '400000', shortUsd: '0' }]);
  });

  it('saves nothing without a cohort or when every reading fails', async () => {
    const store = new MemoryStore();
    expect(await readTopPositioning(deps(store, reader().perp))).toBe(0);
    store.cohort = [A];
    await expect(readTopPositioning(deps(store, reader([A]).perp))).rejects.toThrow('venue down');
    expect(store.positioning).toEqual([]);
  });
});

describe('smart money schedules', () => {
  const lists = { providers: [], save: () => Promise.resolve(0) };

  it('schedules only what the keys allow, skips the others and refuses a job it does not know', async () => {
    const jobs = smartMoneySchedules({ discovery: deps(new MemoryStore(), reader().perp), lists, evm: undefined });
    expect([...jobs.keys()]).toEqual([
      SMART_MONEY_JOB.readPositions,
      SMART_MONEY_JOB.readFills,
      SMART_MONEY_JOB.readCurves,
      SMART_MONEY_JOB.refreshCandidates,
      SMART_MONEY_JOB.analyzeCandidates,
      SMART_MONEY_JOB.readPositioning,
    ]);
    const processor = createSmartMoneyProcessor(jobs);
    expect(await processor({ name: SMART_MONEY_JOB.readEvmMoves })).toBe(0);
    await expect(processor({ name: 'nope' })).rejects.toThrow('unknown smart money job');
  });

  it('adds the lists and the EVM jobs, each on its queue', () => {
    const provider = { id: 'nansen', smartTraders: () => Promise.resolve([]) };
    const evm = {} as FollowedEvmDependencies;
    const market = { providers: [], save: () => Promise.resolve(0), clock: new ManualClock() };
    const jobs = smartMoneySchedules({
      discovery: deps(new MemoryStore(), reader().perp),
      lists: { ...lists, providers: [provider] },
      evm,
      market: {
        fast: market,
        hourly: market,
        signals: {
          figures: () => Promise.resolve([]),
          positioning: () => Promise.resolve([]),
          liquidations: () => Promise.resolve([]),
          save: () => Promise.resolve(0),
          clock: new ManualClock(),
        },
      },
    });
    for (const job of [
      SMART_MONEY_JOB.refreshSmartLists,
      SMART_MONEY_JOB.readMarketFast,
      SMART_MONEY_JOB.readMarketHourly,
      SMART_MONEY_JOB.recordMarketSignals,
    ]) {
      expect(jobs.get(job)?.queue).toBe(DISCOVERY_QUEUE);
    }
    for (const job of [
      SMART_MONEY_JOB.discoverEvmChains,
      SMART_MONEY_JOB.readEvmMoves,
      SMART_MONEY_JOB.readEvmBalances,
    ]) {
      expect(jobs.get(job)?.queue).toBe(FOLLOWED_EVM_QUEUE);
    }
    expect(jobs.size).toBe(Object.keys(SMART_MONEY_JOB).length);
  });
});
