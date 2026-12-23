import { randomUUID } from 'node:crypto';
import { amount, assetId, decimal, evmChainId, nativeAssetId, type AssetId, type Position } from '@defigents/core';
import { createDatabase, schema, tenantBalanceSnapshots, withTenant, type DatabaseHandle } from '@defigents/db';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { positionData, PostgresPortfolioStore } from '../src/postgres-store.ts';
import { ALL_CHAINS } from '../src/services.ts';
import type { WalletRef } from '../src/store.ts';

const ARBITRUM = evmChainId(42161);
const ETH_ARBITRUM = nativeAssetId(ARBITRUM, 60);
const USDC: AssetId = assetId(ARBITRUM, 'erc20', '0xaf88d065e77c8cc2239327c5edb3a432268e5831');
const SPAM: AssetId = assetId(ARBITRUM, 'erc20', '0x000000000000000000000000000000000000dead');
const ADDRESS = '0xd8da6bf26964af9d7eed9e03e53415d37aa96045';

let handle: DatabaseHandle;
let store: PostgresPortfolioStore;
let ref: WalletRef;

async function createTenantWithWallet(): Promise<WalletRef> {
  const tenantId = randomUUID();
  const userId = randomUUID();
  return withTenant(handle.db, { tenantId, userId }, async (tx) => {
    await tx.insert(schema.tenants).values({ id: tenantId, name: 'worker test' });
    await tx.insert(schema.users).values({ id: userId, displayName: 'worker test' });
    await tx.insert(schema.memberships).values({ tenantId, userId, role: 'owner' });
    const [wallet] = await tx
      .insert(schema.wallets)
      .values({ tenantId, namespace: 'eip155', address: ADDRESS, label: 'public' })
      .returning({ id: schema.wallets.id });
    if (!wallet) throw new Error('wallet not inserted');
    return { tenantId, walletId: wallet.id };
  });
}

beforeAll(async () => {
  handle = createDatabase({ connectionString: inject('appUrl') });
  store = new PostgresPortfolioStore(handle.db);
  ref = await createTenantWithWallet();
});

afterAll(async () => {
  await handle.close();
});

describe('PostgresPortfolioStore', () => {
  it('knows every chain the worker can read (foreign keys of assets and active chains)', async () => {
    const rows = await handle.db.select({ id: schema.chains.id }).from(schema.chains);
    const known = new Set(rows.map((r) => r.id));
    expect(ALL_CHAINS.filter((c) => !known.has(c))).toEqual([]);
  });

  it('lists the wallet and loads it inside its tenant', async () => {
    expect(await store.listWalletRefs()).toContainEqual(ref);
    expect(await store.loadWallet(ref)).toEqual({
      ref,
      wallet: { namespace: 'eip155', address: ADDRESS },
      chainsCheckedAt: undefined,
      managed: false,
      managedWalletId: undefined,
      everHeld: false,
    });
    expect(await store.loadWallet({ tenantId: randomUUID(), walletId: ref.walletId })).toBeUndefined();
  });

  it('adds discovered chains without duplicates and stamps the check', async () => {
    const checkedAt = new Date('2026-11-30T10:00:00Z');
    await store.saveDiscovery(ref, { active: [{ chainId: ARBITRUM, source: 'drpc' }], read: [ARBITRUM] }, checkedAt);
    await store.saveDiscovery(ref, { active: [{ chainId: ARBITRUM, source: 'zerion' }], read: [ARBITRUM] }, checkedAt);
    expect(await store.activeChains(ref)).toEqual([ARBITRUM]);
    expect((await store.loadWallet(ref))?.chainsCheckedAt).toEqual(checkedAt);
    expect((await store.loadWallet(ref))?.everHeld).toBe(true);
  });

  it('a chain read with nothing real turns dormant; one not read keeps its state; holdings wake it', async () => {
    const at = new Date('2026-11-30T10:30:00Z');
    // Ethereum not read (its provider failed): Arbitrum's state cannot be judged from it.
    await store.saveDiscovery(ref, { active: [], read: [] }, at);
    expect(await store.activeChains(ref)).toEqual([ARBITRUM]);
    await store.saveDiscovery(ref, { active: [], read: [ARBITRUM] }, at);
    expect(await store.activeChains(ref)).toEqual([]);
    expect((await store.loadWallet(ref))?.everHeld).toBe(true);
    await store.saveDiscovery(ref, { active: [{ chainId: ARBITRUM, source: 'drpc' }], read: [ARBITRUM] }, at);
    expect(await store.activeChains(ref)).toEqual([ARBITRUM]);
  });

  it('skips a chain switched off for everyone (Gnosis, 2026-12-16)', async () => {
    const gnosis = evmChainId(100);
    await store.saveDiscovery(ref, { active: [{ chainId: gnosis, source: 'zerion' }], read: [gnosis] }, new Date());
    expect(await store.activeChains(ref)).toEqual([ARBITRUM]);
  });

  it('knows which assets were judged spam before', async () => {
    const scam = assetId(ARBITRUM, 'erc20', '0x00000000000000000000000000000000000000ee');
    const provenance = { source: 'test', fetchedAt: new Date() };
    await store.saveAssets([{ assetId: scam, symbol: 'VISIT', spam: true, provenance }]);
    expect(await store.knownSpam([scam, USDC, scam])).toEqual(new Set([scam]));
    expect(await store.knownSpam([])).toEqual(new Set());
  });

  it('writes a snapshot with exact amounts and its run', async () => {
    const ts = new Date('2026-11-30T11:00:00Z');
    const provenance = { source: 'alchemy-portfolio', fetchedAt: ts };
    const big = 123_456_789_012_345_678_901_234_567n;
    await store.saveSnapshot(ref, {
      ts,
      balances: [
        { chainId: ARBITRUM, assetId: ETH_ARBITRUM, amount: amount(big, 18), provenance },
        { chainId: ARBITRUM, assetId: USDC, amount: amount(5_000_000n, 6), provenance },
      ],
      covered: [ARBITRUM],
      failed: [{ chainId: evmChainId(1), reason: 'alchemy: HTTP 503' }],
      sources: { [ARBITRUM]: 'alchemy-portfolio' },
    });
    const { rows, runs } = await withTenant(handle.db, { tenantId: ref.tenantId }, async (tx) => ({
      rows: await tx.select().from(tenantBalanceSnapshots),
      runs: await tx.select().from(schema.balanceSnapshotRuns),
    }));
    expect(rows.map((r) => [r.assetId, BigInt(r.raw), Number(r.decimals)])).toEqual(
      expect.arrayContaining([
        [ETH_ARBITRUM, big, 18],
        [USDC, 5_000_000n, 6],
      ]),
    );
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ covered: [ARBITRUM], sources: { [ARBITRUM]: 'alchemy-portfolio' } });
  });

  it('gives the holdings of the latest snapshot that read each chain', async () => {
    const own = await createTenantWithWallet();
    const ethereum = evmChainId(1);
    const ethMainnet = nativeAssetId(ethereum, 60);
    const at = (hoursAgo: number): Date => new Date(Date.now() - hoursAgo * 3_600_000);
    const provenance = { source: 'test', fetchedAt: at(0) };
    expect(await store.latestHoldings(own)).toEqual(new Map());
    await store.saveSnapshot(own, {
      ts: at(2),
      balances: [
        { chainId: ARBITRUM, assetId: ETH_ARBITRUM, amount: amount(7n, 18), provenance },
        { chainId: ethereum, assetId: ethMainnet, amount: amount(3n, 18), provenance },
      ],
      covered: [ARBITRUM, ethereum],
      failed: [],
      sources: {},
    });
    // An hour later Arbitrum holds only USDC and Ethereum could not be read: it keeps its values.
    await store.saveSnapshot(own, {
      ts: at(1),
      balances: [
        { chainId: ARBITRUM, assetId: USDC, amount: amount(5_000_000n, 6), provenance },
        { chainId: ARBITRUM, assetId: ETH_ARBITRUM, amount: amount(0n, 18), provenance },
      ],
      covered: [ARBITRUM],
      failed: [{ chainId: ethereum, reason: 'down' }],
      sources: {},
    });
    expect(await store.latestHoldings(own)).toEqual(
      new Map([
        [ARBITRUM, new Map([[USDC, 5_000_000n]])],
        [ethereum, new Map([[ethMainnet, 3n]])],
      ]),
    );
    expect(await store.latestHoldings({ tenantId: randomUUID(), walletId: own.walletId })).toEqual(new Map());
  });

  it('replaces the positions of a chain read, but not those of the protocols that could not be read', async () => {
    const own = await createTenantWithWallet();
    const position = (protocol: string, raw: bigint): Position => ({
      chainId: ARBITRUM,
      key: protocol,
      kind: 'lending',
      protocol,
      label: protocol,
      lines: [{ role: 'supplied', assetId: USDC, amount: amount(raw, 6), apr: decimal('4.13') }],
      entries: [],
      apr: decimal('-1.5'),
    });
    const stored = async () => {
      const rows = await withTenant(handle.db, { tenantId: own.tenantId }, (tx) =>
        tx.select().from(schema.positions).where(eq(schema.positions.walletId, own.walletId)),
      );
      return rows
        .map((r) => [r.protocol, (r.data as { lines: { raw: string }[] }).lines[0]?.raw])
        .toSorted(([a = ''], [b = '']) => a.localeCompare(b));
    };
    await store.savePositions(own, [ARBITRUM], [position('a', 1n), position('b', 1n)], 'test');
    await store.savePositions(own, [ARBITRUM], [position('a', 2n)], 'test', ['b']);
    expect(await stored()).toEqual([
      ['a', '2'],
      ['b', '1'],
    ]);
    await store.savePositions(own, [ARBITRUM], [position('a', 3n)], 'test');
    expect(await stored()).toEqual([['a', '3']]);
    expect(positionData(position('a', 1n))).toMatchObject({ apr: '-1.5', lines: [{ apr: '4.13' }] });
  });

  it('keeps asset metadata global and prices only what is not spam', async () => {
    const provenance = { source: 'zerion', fetchedAt: new Date() };
    await store.saveAssets([
      { assetId: USDC, decimals: 6, symbol: 'USDC', spam: false, provenance },
      { assetId: SPAM, decimals: 18, symbol: 'SCAM', spam: true, provenance },
      { assetId: ETH_ARBITRUM, decimals: 18, symbol: 'ETH', provenance },
    ]);
    const toPrice = await store.assetsToPrice(new Date(Date.now() - 60_000));
    expect(toPrice).toEqual(expect.arrayContaining([USDC, ETH_ARBITRUM]));
    expect(toPrice).not.toContain(SPAM);
    expect(await store.knownTokens(ARBITRUM, 10)).toEqual([USDC]);
  });

  it('stores prices with their provider and time', async () => {
    const fetchedAt = new Date('2026-11-30T12:00:00Z');
    await store.savePrices([
      { assetId: USDC, usd: decimal('0.99987'), provenance: { source: 'defillama', fetchedAt } },
    ]);
    const rows = await handle.db.select().from(schema.prices);
    expect(rows).toContainEqual({ assetId: USDC, ts: fetchedAt, usd: '0.99987', source: 'defillama' });
  });
});
