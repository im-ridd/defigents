import { JOB, snapshotJobId, type WalletJobData } from '@defigents/jobs';
import type { Job, Queue } from 'bullmq';
import { describe, expect, it } from 'vitest';
import type { JobDependencies } from './jobs/portfolio-jobs.ts';
import { createProcessor } from './queue.ts';

const TENANT = '00000000-0000-4000-8000-000000000001';
const OTHER = '00000000-0000-4000-8000-000000000002';
const W1 = '00000000-0000-4000-8000-0000000000a1';
const W2 = '00000000-0000-4000-8000-0000000000a2';
const W3 = '00000000-0000-4000-8000-0000000000a3';

/** A queue holding one delayed snapshot (W1, planned by the round) and one waiting (W2). */
function fakeQueue() {
  const added: { name: string; id: string | undefined }[] = [];
  const promoted: string[] = [];
  const jobs = new Map([
    [snapshotJobId(W1), { delayed: true }],
    [snapshotJobId(W2), { delayed: false }],
  ]);
  const queue = {
    getJob: (id: string) => {
      const job = jobs.get(id);
      return Promise.resolve(
        job && {
          isDelayed: () => Promise.resolve(job.delayed),
          promote: () => {
            promoted.push(id);
            return Promise.resolve();
          },
        },
      );
    },
    add: (name: string, _data: unknown, opts: { jobId?: string }) => {
      added.push({ name, id: opts.jobId });
      return Promise.resolve({});
    },
  } as unknown as Queue;
  return { queue, added, promoted };
}

describe('manual refresh', () => {
  it("moves the workspace's snapshots forward, prices now and asks for a history step", async () => {
    const { queue, added, promoted } = fakeQueue();
    const refs: WalletJobData[] = [
      { tenantId: TENANT, walletId: W1 },
      { tenantId: TENANT, walletId: W2 },
      { tenantId: TENANT, walletId: W3 },
      { tenantId: OTHER, walletId: '00000000-0000-4000-8000-0000000000b1' },
    ];
    const history: string[][] = [];
    const deps = { store: { listWalletRefs: () => Promise.resolve(refs) } } as unknown as JobDependencies;
    const process = createProcessor(
      queue,
      deps,
      { snapshotIntervalMs: 3_600_000, pricesIntervalMs: 900_000 },
      {
        catchUpHistory: (asked) => {
          history.push(asked.map((r) => r.walletId));
          return Promise.resolve(asked.length);
        },
      },
    );
    const result = await process({ name: JOB.refreshWorkspace, data: { tenantId: TENANT } } as unknown as Job);
    expect(result).toEqual({ wallets: 3, historySteps: 3 });
    // W1 was waiting for the round: moved forward. W2 is already waiting. W3 had none: added.
    expect(promoted).toEqual([snapshotJobId(W1)]);
    expect(added).toEqual([
      { name: JOB.snapshotWallet, id: snapshotJobId(W3) },
      { name: JOB.refreshPrices, id: 'refresh-prices-on-request' },
    ]);
    expect(history).toEqual([[W1, W2, W3]]);
  });

  it('refreshes only the wallet asked for', async () => {
    const { queue, promoted } = fakeQueue();
    const deps = {
      store: {
        listWalletRefs: () =>
          Promise.resolve([
            { tenantId: TENANT, walletId: W1 },
            { tenantId: TENANT, walletId: W3 },
          ]),
      },
    } as unknown as JobDependencies;
    const process = createProcessor(
      queue,
      deps,
      { snapshotIntervalMs: 3_600_000, pricesIntervalMs: 900_000 },
      { catchUpHistory: (asked) => Promise.resolve(asked.length) },
    );
    const result = await process({
      name: JOB.refreshWorkspace,
      data: { tenantId: TENANT, walletId: W1 },
    } as unknown as Job);
    expect(result).toEqual({ wallets: 1, historySteps: 1 });
    expect(promoted).toEqual([snapshotJobId(W1)]);
  });
});

describe('snapshot of a wallet', () => {
  /** A wallet whose networks are looked for (first snapshot) or not (discovered an hour ago). */
  async function snapshot(checkedAt: Date | undefined): Promise<string[][]> {
    const { queue } = fakeQueue();
    const empty = { balances: [], assets: [], covered: [], failed: [], sources: {} };
    const deps = {
      store: {
        loadWallet: () =>
          Promise.resolve({
            ref: { tenantId: TENANT, walletId: W1 },
            wallet: { namespace: 'eip155', address: '0x0000000000000000000000000000000000000001' },
            chainsCheckedAt: checkedAt,
            managed: false,
          }),
        saveDiscovery: () => Promise.resolve(),
        activeChains: () => Promise.resolve(['eip155:1']),
        saveAssets: () => Promise.resolve(),
        saveSnapshot: () => Promise.resolve(),
      },
      services: {
        familyChains: () => [],
        activity: { getActivity: () => Promise.resolve({ active: [], checked: [], failed: [] }) },
        balances: { getBalances: () => Promise.resolve(empty) },
      },
      clock: { now: () => Date.UTC(2026, 11, 5, 12) },
      discoveryIntervalMs: 86_400_000,
    } as unknown as JobDependencies;
    const history: string[][] = [];
    const process = createProcessor(
      queue,
      deps,
      { snapshotIntervalMs: 3_600_000, pricesIntervalMs: 900_000 },
      {
        catchUpHistory: (asked) => {
          history.push(asked.map((r) => r.walletId));
          return Promise.resolve(asked.length);
        },
      },
    );
    await process({ name: JOB.snapshotWallet, data: { tenantId: TENANT, walletId: W1 } } as unknown as Job);
    return history;
  }

  it('starts reading the history of the networks it just found, without waiting for the next plan', async () => {
    expect(await snapshot(undefined)).toEqual([[W1]]);
  });

  it('leaves the history to its plan when the networks were not looked for', async () => {
    expect(await snapshot(new Date(Date.UTC(2026, 11, 5, 11)))).toEqual([]);
  });
});
