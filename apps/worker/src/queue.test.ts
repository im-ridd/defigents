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
  const added: { name: string; id: string | undefined; data: unknown }[] = [];
  const promoted: string[] = [];
  const updated: { id: string; data: unknown }[] = [];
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
          isWaiting: () => Promise.resolve(!job.delayed),
          updateData: (data: unknown) => {
            updated.push({ id, data });
            return Promise.resolve();
          },
          promote: () => {
            promoted.push(id);
            return Promise.resolve();
          },
        },
      );
    },
    add: (name: string, data: unknown, opts: { jobId?: string }) => {
      added.push({ name, id: opts.jobId, data });
      return Promise.resolve({});
    },
  } as unknown as Queue;
  return { queue, added, promoted, updated };
}

describe('manual refresh', () => {
  it("moves the workspace's snapshots forward and prices now; the snapshots decide on the history", async () => {
    const { queue, added, promoted, updated } = fakeQueue();
    const refs: WalletJobData[] = [
      { tenantId: TENANT, walletId: W1 },
      { tenantId: TENANT, walletId: W2 },
      { tenantId: TENANT, walletId: W3 },
      { tenantId: OTHER, walletId: '00000000-0000-4000-8000-0000000000b1' },
    ];
    const history: string[] = [];
    const deps = { store: { listWalletRefs: () => Promise.resolve(refs) } } as unknown as JobDependencies;
    const process = createProcessor(
      queue,
      deps,
      { snapshotIntervalMs: 3_600_000, pricesIntervalMs: 900_000 },
      {
        catchUpHistory: (ref) => {
          history.push(ref.walletId);
          return Promise.resolve(1);
        },
      },
    );
    const result = await process({ name: JOB.refreshWorkspace, data: { tenantId: TENANT } } as unknown as Job);
    expect(result).toEqual({ wallets: 3 });
    // W1 was waiting for the round: moved forward. W2 is already waiting. W3 had none: added.
    expect(promoted).toEqual([snapshotJobId(W1)]);
    expect(added).toEqual([
      { name: JOB.snapshotWallet, id: snapshotJobId(W3), data: { tenantId: TENANT, walletId: W3, discover: true } },
      { name: JOB.refreshPrices, id: 'refresh-prices-on-request', data: {} },
    ]);
    // The jobs not started yet search all the networks too (funds may sit on a dormant one).
    expect(updated).toEqual([
      { id: snapshotJobId(W1), data: { tenantId: TENANT, walletId: W1, discover: true } },
      { id: snapshotJobId(W2), data: { tenantId: TENANT, walletId: W2, discover: true } },
    ]);
    expect(history).toEqual([]);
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
      { catchUpHistory: () => Promise.resolve(0) },
    );
    const result = await process({
      name: JOB.refreshWorkspace,
      data: { tenantId: TENANT, walletId: W1 },
    } as unknown as Job);
    expect(result).toEqual({ wallets: 1 });
    expect(promoted).toEqual([snapshotJobId(W1)]);
  });
});

describe('snapshot of a wallet', () => {
  const ETH = 'eip155:1/slip44:60';
  const USDC = 'eip155:1/erc20:0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48';
  const provenance = { source: 'test', fetchedAt: new Date(0) };

  /** A wallet read on Ethereum an hour after its networks were looked for, holding `now`. */
  async function snapshot(before: ReadonlyMap<string, bigint>, now: readonly [string, bigint][]) {
    const { queue, added } = fakeQueue();
    const report = {
      balances: now.map(([assetId, raw]) => ({
        chainId: 'eip155:1',
        assetId,
        amount: { raw, decimals: 18 },
        provenance,
      })),
      assets: [],
      covered: ['eip155:1'],
      failed: [],
      sources: {},
    };
    const deps = {
      store: {
        loadWallet: () =>
          Promise.resolve({
            ref: { tenantId: TENANT, walletId: W1 },
            wallet: { namespace: 'eip155', address: '0x0000000000000000000000000000000000000001' },
            chainsCheckedAt: new Date(Date.UTC(2026, 11, 5, 11)),
            managed: false,
            managedWalletId: undefined,
            everHeld: true,
          }),
        activeChains: () => Promise.resolve(['eip155:1']),
        latestHoldings: () => Promise.resolve(new Map([['eip155:1', before]])),
        saveAssets: () => Promise.resolve(),
        saveSnapshot: () => Promise.resolve(),
      },
      services: { familyChains: () => [], balances: { getBalances: () => Promise.resolve(report) } },
      clock: { now: () => Date.UTC(2026, 11, 5, 12) },
      discoveryIntervalMs: 86_400_000,
    } as unknown as JobDependencies;
    const history: [string, readonly string[]][] = [];
    const process = createProcessor(
      queue,
      deps,
      { snapshotIntervalMs: 3_600_000, pricesIntervalMs: 900_000 },
      {
        catchUpHistory: (ref, chains) => {
          history.push([ref.walletId, chains]);
          return Promise.resolve(chains.length);
        },
      },
    );
    await process({ name: JOB.snapshotWallet, data: { tenantId: TENANT, walletId: W1 } } as unknown as Job);
    return { history, prices: added.filter((a) => a.name === JOB.refreshPrices).length };
  }

  it('asks for a history step on a chain whose balances changed, and prices a new coin now', async () => {
    const result = await snapshot(new Map([[ETH, 5n]]), [
      [ETH, 4n],
      [USDC, 10n],
    ]);
    expect(result).toEqual({ history: [[W1, ['eip155:1']]], prices: 1 });
  });

  it('only reads the history when an amount moved, without pricing again', async () => {
    expect(await snapshot(new Map([[ETH, 5n]]), [[ETH, 4n]])).toEqual({ history: [[W1, ['eip155:1']]], prices: 0 });
  });

  it('reads nothing more when the balances are the same', async () => {
    expect(await snapshot(new Map([[ETH, 5n]]), [[ETH, 5n]])).toEqual({ history: [], prices: 0 });
  });
});
