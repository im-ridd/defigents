import { randomUUID } from 'node:crypto';
import {
  assetId,
  evmChainId,
  nativeAssetId,
  walletAddress,
  type AssetInfo,
  type ChainId,
  type HistoryProvider,
  type HistoryRequest,
  type LedgerTransaction,
  type NativeBalanceReader,
} from '@defigents/core';
import { createDatabase, schema, withTenant, type DatabaseHandle } from '@defigents/db';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { PostgresHistoryStore } from '../src/history-store.ts';
import { syncHistory, type HistoryDependencies } from '../src/jobs/history-jobs.ts';
import type { WalletRef } from '../src/store.ts';

const ETHEREUM = evmChainId(1);
const GNOSIS = evmChainId(100);
const ETH = nativeAssetId(ETHEREUM, 60);
const TOKEN = assetId(ETHEREUM, 'erc20', '0x00000000000000000000000000000000000000aa');
const ADDRESS = '0xd8da6bf26964af9d7eed9e03e53415d37aa96045';

let handle: DatabaseHandle;
let history: PostgresHistoryStore;
let ref: WalletRef;
const savedAssets: AssetInfo[] = [];

async function createTenantWithWallet(): Promise<WalletRef> {
  const tenantId = randomUUID();
  const userId = randomUUID();
  return withTenant(handle.db, { tenantId, userId }, async (tx) => {
    await tx.insert(schema.tenants).values({ id: tenantId, name: 'history test' });
    await tx.insert(schema.users).values({ id: userId, displayName: 'history test' });
    await tx.insert(schema.memberships).values({ tenantId, userId, role: 'owner' });
    const [wallet] = await tx
      .insert(schema.wallets)
      .values({ tenantId, namespace: 'eip155', address: ADDRESS, label: 'public' })
      .returning({ id: schema.wallets.id });
    if (!wallet) throw new Error('wallet not inserted');
    return { tenantId, walletId: wallet.id };
  });
}

function transaction(hash: string, deltas: bigint[]): LedgerTransaction {
  return {
    chainId: ETHEREUM,
    hash,
    blockNumber: 100n,
    timestamp: new Date('2026-01-01T00:00:00Z'),
    status: 'success',
    movements: deltas.map((delta, i) => ({ assetId: i === 0 ? TOKEN : ETH, delta })),
    fee: 21_000n,
    feeAsset: ETH,
    counterparty: '0x0000000000000000000000000000000000000001',
    kind: 'send',
    complete: true,
    source: 'fake',
  };
}

/** A provider answering from a script of steps, recording what it was asked. */
function fakeProvider(steps: (string | Error)[]): HistoryProvider & { requests: HistoryRequest[] } {
  const requests: HistoryRequest[] = [];
  return {
    id: 'fake',
    requests,
    supportsChain: (chain: ChainId) => chain === ETHEREUM,
    async syncStep(request) {
      requests.push(request);
      const next = steps.shift();
      if (next instanceof Error) throw next;
      const known = await request.known(['0xa', '0xb']);
      const transactions = ['0xa', '0xb'].filter((h) => !known.has(h)).map((h) => transaction(h, [-5n, 10n ** 30n]));
      return { transactions, assets: [], state: next ?? 'end', complete: next === 'end' };
    },
  };
}

function deps(provider: HistoryProvider, balanceReaders: NativeBalanceReader[] = []): HistoryDependencies {
  return {
    history,
    providers: [provider],
    balanceReaders,
    store: {
      listWalletRefs: () => Promise.resolve([ref]),
      activeChains: () => Promise.resolve([ETHEREUM]),
      loadWallet: (r) =>
        Promise.resolve({
          ref: r,
          wallet: walletAddress('eip155', ADDRESS),
          chainsCheckedAt: undefined,
          managed: false,
          managedWalletId: undefined,
          everHeld: true,
        }),
      saveAssets: (assets) => {
        savedAssets.push(...assets);
        return Promise.resolve();
      },
    },
  };
}

beforeAll(async () => {
  handle = createDatabase({ connectionString: inject('appUrl') });
  history = new PostgresHistoryStore(handle.db);
  ref = await createTenantWithWallet();
});

afterAll(async () => {
  await handle.close();
});

describe('history steps on Postgres', () => {
  it('saves transactions, exact movements and progress, then resumes from that progress', async () => {
    const provider = fakeProvider(['page-1', 'end']);
    expect(await syncHistory({ ...ref, chainId: ETHEREUM }, deps(provider))).toEqual({
      status: 'saved',
      transactions: 2,
      complete: false,
    });
    expect(await history.loadSync(ref, ETHEREUM)).toEqual({ source: 'fake', state: 'page-1', complete: false });
    const moves = await withTenant(handle.db, { tenantId: ref.tenantId }, (tx) =>
      tx.select().from(schema.walletMovements),
    );
    expect(moves.map((m) => m.delta).sort((a, b) => a.localeCompare(b))).toEqual([
      '-5',
      '-5',
      '1000000000000000000000000000000',
      '1000000000000000000000000000000',
    ]);
    expect(savedAssets.map((a) => a.assetId)).toEqual(expect.arrayContaining([TOKEN, ETH]));

    // Second step: the stored progress is passed back and stored hashes are not rebuilt.
    expect(await syncHistory({ ...ref, chainId: ETHEREUM }, deps(provider))).toMatchObject({
      transactions: 0,
      complete: true,
    });
    expect(provider.requests[1]?.state).toBe('page-1');
    expect((await history.progress(ref)).get(ETHEREUM)).toMatchObject({ complete: true, failing: false });
    expect((await history.progress(ref)).get(ETHEREUM)?.syncedAt).toBeInstanceOf(Date);
  });

  it('reads again the programs of transactions stored without them, and never twice', async () => {
    expect((await history.unreadPrograms(ref, ETHEREUM, 'fake', 10)).sort((a, b) => a.localeCompare(b))).toEqual([
      '0xa',
      '0xb',
    ]);
    expect(await history.unreadPrograms(ref, ETHEREUM, 'other', 10)).toEqual([]);
    const reread: HistoryProvider = {
      id: 'fake',
      supportsChain: (chain: ChainId) => chain === ETHEREUM,
      async syncStep(request) {
        const unread = (await request.unreadPrograms?.(10)) ?? [];
        expect(unread).toHaveLength(2);
        return {
          transactions: [{ ...transaction('0xa', [-5n, 10n ** 30n]), programs: ['Perps1'] }],
          unreadable: ['0xb'],
          assets: [],
          state: 'end',
          complete: true,
        };
      },
    };
    await syncHistory({ ...ref, chainId: ETHEREUM }, deps(reread));
    const rows = await withTenant(handle.db, { tenantId: ref.tenantId }, (tx) =>
      tx
        .select({ hash: schema.walletTransactions.hash, programs: schema.walletTransactions.programs })
        .from(schema.walletTransactions)
        .orderBy(schema.walletTransactions.hash),
    );
    expect(rows).toEqual([
      { hash: '0xa', programs: ['Perps1'] },
      { hash: '0xb', programs: [] },
    ]);
    expect(await history.unreadPrograms(ref, ETHEREUM, 'fake', 10)).toEqual([]);
    const moves = await withTenant(handle.db, { tenantId: ref.tenantId }, (tx) =>
      tx.select().from(schema.walletMovements),
    );
    expect(moves).toHaveLength(4);
  });

  it('keeps the progress and records the error when a step fails', async () => {
    const provider = fakeProvider([new Error('provider down')]);
    const other = await createTenantWithWallet();
    await expect(syncHistory({ ...other, chainId: ETHEREUM }, deps(provider))).rejects.toThrow('provider down');
    const [row] = await withTenant(handle.db, { tenantId: other.tenantId }, (tx) =>
      tx.select().from(schema.historySync),
    );
    expect(row?.lastError).toContain('provider down');
    expect((await history.progress(other)).get(ETHEREUM)).toMatchObject({
      complete: false,
      syncedAt: undefined,
      failing: true,
    });
    expect(await history.progress({ tenantId: randomUUID(), walletId: other.walletId })).toEqual(new Map());
  });

  it('skips chains no provider reads, and never shows a tenant the history of another', async () => {
    expect(await syncHistory({ ...ref, chainId: GNOSIS }, deps(fakeProvider([])))).toMatchObject({
      status: 'unsupported',
    });
    const stranger = await createTenantWithWallet();
    const seen = await withTenant(handle.db, { tenantId: stranger.tenantId }, (tx) =>
      tx.select().from(schema.walletTransactions),
    );
    expect(seen).toEqual([]);
  });
});

describe('balance check of complete histories', () => {
  it('turns a balance change the history does not explain into a movement at its block', async () => {
    const owner = await createTenantWithWallet();
    // The history knows 50 ETH received at block 100; the chain also credited 9 at block 37 (a bridge).
    const provider: HistoryProvider = {
      id: 'fake',
      supportsChain: (chain) => chain === ETHEREUM,
      syncStep: () =>
        Promise.resolve({
          transactions: [{ ...transaction('0xc', [0n, 50n]), movements: [{ assetId: ETH, delta: 50n }], fee: null }],
          assets: [],
          state: 'end',
          complete: true,
          coveredThrough: 1000n,
        }),
    };
    const reader: NativeBalanceReader = {
      id: 'fake-balances',
      supportsChain: (chain) => chain === ETHEREUM,
      nativeAsset: () => ETH,
      balanceAt: (_wallet, _chain, block) => Promise.resolve((block >= 37n ? 9n : 0n) + (block >= 100n ? 50n : 0n)),
      blockTime: () => Promise.resolve(new Date('2025-06-01T00:00:00Z')),
    };
    expect(await syncHistory({ ...owner, chainId: ETHEREUM }, deps(provider, [reader]))).toMatchObject({
      complete: true,
    });
    const moves = await withTenant(handle.db, { tenantId: owner.tenantId }, (tx) =>
      tx.select().from(schema.walletMovements),
    );
    const pairs = moves.map((m) => `${m.hash} ${m.delta}`).sort((a, b) => a.localeCompare(b));
    expect(pairs).toEqual(['0xc 50', 'virtual-balance-37 9']);
    expect((await history.loadSync(owner, ETHEREUM))?.checked).toEqual({ block: 936n, balance: 59n });
  });
});

describe('running totals', () => {
  it('adds the movements of a daily total instead of skipping it', async () => {
    const owner = await createTenantWithWallet();
    const total = (delta: bigint, ts: string): LedgerTransaction => ({
      ...transaction('witness-rewards-2026-12-01', [delta]),
      timestamp: new Date(ts),
      accumulate: true,
    });
    await history.saveStep(owner, ETHEREUM, {
      source: 'fake',
      state: 's1',
      complete: false,
      transactions: [total(5n, '2026-12-01T01:00:00Z')],
    });
    await history.saveStep(owner, ETHEREUM, {
      source: 'fake',
      state: 's2',
      complete: false,
      transactions: [total(7n, '2026-12-01T09:00:00Z')],
    });
    const [row] = await withTenant(handle.db, { tenantId: owner.tenantId }, (tx) =>
      tx.select().from(schema.walletMovements),
    );
    expect(row?.delta).toBe('12');
    const [header] = await withTenant(handle.db, { tenantId: owner.tenantId }, (tx) =>
      tx.select().from(schema.walletTransactions),
    );
    expect(header?.ts.toISOString()).toBe('2026-12-01T09:00:00.000Z');
  });
});
