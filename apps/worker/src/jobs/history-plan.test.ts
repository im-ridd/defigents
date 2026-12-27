import { evmChainId, type ChainId, type HistoryProvider } from '@defigents/core';
import { HISTORY_JOB, historyJobId } from '@defigents/jobs';
import type { Queue } from 'bullmq';
import { describe, expect, it } from 'vitest';
import type { HistoryProgress, HistoryStore } from '../history-store.ts';
import type { WalletRef } from '../store.ts';
import { planHistory, planHistoryFor, readHistoryNow, type HistoryDependencies } from './history-jobs.ts';
import { isStepDue } from './step-due.ts';

const NOW = Date.UTC(2026, 11, 12, 12);
const HOUR = 3_600_000;
const ETHEREUM = evmChainId(1);
const BASE = evmChainId(8453);
const GNOSIS = evmChainId(100);
const SOLANA = 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp' as ChainId;
const REF: WalletRef = {
  tenantId: '00000000-0000-4000-8000-000000000001',
  walletId: '00000000-0000-4000-8000-000000000002',
};

const ago = (hours: number): Date => new Date(NOW - hours * HOUR);
const progress = (over: Partial<HistoryProgress> = {}): HistoryProgress => ({
  complete: true,
  syncedAt: ago(1),
  updatedAt: ago(1),
  failing: false,
  ...over,
});

/** A queue that records what is added and already holds the jobs with the ids given. */
function fakeQueue(holding: readonly string[] = [], delayed = false) {
  const added: { id: string; chainId: string; delay: number | undefined }[] = [];
  const queue = {
    getJob: (id: string) =>
      Promise.resolve(holding.includes(id) ? { isDelayed: () => Promise.resolve(delayed) } : undefined),
    add: (_name: string, data: { chainId: string }, opts: { jobId: string; delay?: number }) => {
      added.push({ id: opts.jobId, chainId: data.chainId, delay: opts.delay });
      return Promise.resolve({});
    },
    addBulk: (jobs: { name: string; data: { chainId: string }; opts: { jobId: string; delay?: number } }[]) => {
      for (const job of jobs) {
        expect(job.name).toBe(HISTORY_JOB.sync);
        added.push({ id: job.opts.jobId, chainId: job.data.chainId, delay: job.opts.delay });
      }
      return Promise.resolve([]);
    },
  } as unknown as Queue;
  return { queue, added };
}

function deps(state: ReadonlyMap<ChainId, HistoryProgress>, active: readonly ChainId[]): HistoryDependencies {
  const provider = { id: 'fake', supportsChain: (c: ChainId) => c !== GNOSIS } as unknown as HistoryProvider;
  return {
    providers: [provider],
    balanceReaders: [],
    history: { progress: () => Promise.resolve(new Map(state)) } as unknown as HistoryStore,
    store: {
      listWalletRefs: () => Promise.resolve([REF]),
      activeChains: () => Promise.resolve([...active]),
      loadWallet: () => Promise.resolve(undefined),
      saveAssets: () => Promise.resolve(),
    },
  };
}

describe('when a history gets a step', () => {
  it('reads a history never read and one still being filled', () => {
    expect(isStepDue(undefined, NOW)).toBe(true);
    expect(isStepDue(progress({ complete: false }), NOW)).toBe(true);
  });

  it('leaves a complete history alone until the daily pass', () => {
    expect(isStepDue(progress({ syncedAt: ago(23) }), NOW)).toBe(false);
    expect(isStepDue(progress({ syncedAt: ago(24) }), NOW)).toBe(true);
    expect(isStepDue(progress({ syncedAt: undefined }), NOW)).toBe(true);
  });

  it('tries a failing history again only an hour after the failure', () => {
    expect(isStepDue(progress({ failing: true, complete: false, updatedAt: ago(0.5) }), NOW)).toBe(false);
    expect(isStepDue(progress({ failing: true, syncedAt: ago(48), updatedAt: ago(1) }), NOW)).toBe(true);
  });
});

describe('history plans', () => {
  it('plans only the histories that are due, on chains a provider reads, not already queued', async () => {
    const state = new Map([
      [ETHEREUM, progress()],
      [BASE, progress({ syncedAt: ago(30) })],
      [GNOSIS, progress({ syncedAt: ago(30) })],
    ]);
    const queued = historyJobId({ ...REF, chainId: SOLANA });
    const { queue, added } = fakeQueue([queued]);
    expect(await planHistory(queue, deps(state, [ETHEREUM, BASE, GNOSIS, SOLANA]), NOW)).toBe(1);
    expect(added).toEqual([{ id: historyJobId({ ...REF, chainId: BASE }), chainId: BASE, delay: undefined }]);
  });

  it('plans the chains whose balances changed a minute later, skipping a step already on its way', async () => {
    const next = `${historyJobId({ ...REF, chainId: BASE })}-next`;
    const { queue, added } = fakeQueue([next]);
    expect(await planHistoryFor(queue, deps(new Map(), []), REF, [ETHEREUM, BASE, GNOSIS])).toBe(1);
    expect(added).toEqual([{ id: historyJobId({ ...REF, chainId: ETHEREUM }), chainId: ETHEREUM, delay: 60_000 }]);
  });

  it('reads at once, too, where a step waits for the indexers and someone waits for it', async () => {
    const id = historyJobId({ ...REF, chainId: BASE });
    const waiting = fakeQueue([id], true);
    expect(await readHistoryNow(waiting.queue, REF, BASE)).toBe(true);
    expect(waiting.added).toEqual([{ id: `${id}-now`, chainId: BASE, delay: undefined }]);
    for (const idle of [fakeQueue(), fakeQueue([id])]) {
      expect(await readHistoryNow(idle.queue, REF, BASE)).toBe(false);
      expect(idle.added).toEqual([]);
    }
  });
});
