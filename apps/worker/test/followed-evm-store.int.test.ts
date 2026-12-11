import { randomUUID } from 'node:crypto';
import { assetId, evmChainId, nativeAssetId, traderAddress, type TraderAddress } from '@defigents/core';
import { createDatabase, schema, withTenant, type DatabaseHandle } from '@defigents/db';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { PostgresFollowedEvmStore } from '../src/followed-evm-store.ts';

const BASE = evmChainId(8453);
const ETH = nativeAssetId(BASE, 60);
const TOKEN = assetId(BASE, 'erc20', `0x${'7'.repeat(40)}`);

let handle: DatabaseHandle;
let store: PostgresFollowedEvmStore;

function randomTrader(): TraderAddress {
  return traderAddress(`0x${randomUUID().replaceAll('-', '')}${'0'.repeat(8)}`);
}

async function follow(address: TraderAddress): Promise<void> {
  const tenantId = randomUUID();
  const userId = randomUUID();
  await withTenant(handle.db, { tenantId, userId }, async (tx) => {
    await tx.insert(schema.tenants).values({ id: tenantId, name: 'followed evm test' });
    await tx.insert(schema.users).values({ id: userId, displayName: 'followed evm test' });
    await tx.insert(schema.memberships).values({ tenantId, userId, role: 'owner' });
    await tx.insert(schema.followedWallets).values({ tenantId, address, label: 'whale' });
  });
}

async function followedState(address: TraderAddress) {
  return (await store.followed()).find((s) => s.address === address);
}

beforeAll(() => {
  handle = createDatabase({ connectionString: inject('appUrl') });
  store = new PostgresFollowedEvmStore(handle.db);
});

afterAll(async () => {
  await handle.close();
});

describe('PostgresFollowedEvmStore', () => {
  it('lists a followed address without chains until they are checked', async () => {
    const address = randomTrader();
    await follow(address);
    const before = await followedState(address);
    expect(before).toMatchObject({ address, chains: null, chainsCheckedAt: null });
    expect(before?.since).toBeInstanceOf(Date);
    expect(before?.sync.size).toBe(0);
    await store.saveChains(address, [BASE]);
    const after = await followedState(address);
    expect(after?.chains).toEqual([BASE]);
    expect(after?.chainsCheckedAt).toBeInstanceOf(Date);
  });

  it('stores the moves of a step with its progress, and knows their hashes afterwards', async () => {
    const address = randomTrader();
    await follow(address);
    const ts = new Date('2026-12-05T10:00:00Z');
    const move = {
      ts,
      kind: 'swap' as const,
      price: null,
      valueUsd: null,
      hash: '0xfeed',
      approximate: true,
    };
    const written = await store.saveMoves(
      address,
      BASE,
      [
        { ...move, ref: `0xfeed:${ETH}`, asset: ETH, quantity: '-1.5', price: '3000', valueUsd: '4500' },
        { ...move, ref: `0xfeed:${TOKEN}`, asset: TOKEN, quantity: '1000' },
      ],
      { state: 'page-2', complete: false },
    );
    expect(written).toBe(2);
    expect(await store.knownHashes(address, BASE, ['0xfeed', '0xother'])).toEqual(new Set(['0xfeed']));
    expect(await store.knownHashes(address, evmChainId(1), ['0xfeed'])).toEqual(new Set());
    expect((await followedState(address))?.sync.get(BASE)).toMatchObject({
      state: 'page-2',
      complete: false,
      failing: false,
    });
    expect((await followedState(address))?.sync.get(BASE)?.syncedAt).toBeInstanceOf(Date);
    const events = await handle.db.select().from(schema.trackedEvents).where(eq(schema.trackedEvents.address, address));
    expect(events.map((e) => [e.source, e.asset, e.quantity, e.valueUsd, e.approximate])).toEqual(
      expect.arrayContaining([
        [BASE, ETH, '-1.5', '4500', true],
        [BASE, TOKEN, '1000', null, true],
      ]),
    );
  });

  it('saves the assets it describes and reads them back', async () => {
    const token = assetId(BASE, 'erc20', `0x${randomUUID().replaceAll('-', '')}${'1'.repeat(8)}`);
    await store.saveAssets([
      {
        assetId: token,
        decimals: 9,
        symbol: 'TKN',
        name: 'Token',
        spam: true,
        provenance: { source: 'test', fetchedAt: new Date() },
      },
    ]);
    expect((await store.assets([token, ETH])).get(token)).toEqual({
      decimals: 9,
      spam: true,
      symbol: 'TKN',
      name: 'Token',
    });
  });

  it('replaces the balances and records the errors per chain or per address', async () => {
    const address = randomTrader();
    await follow(address);
    const eth = { chainId: BASE, asset: ETH, quantity: '2', priceUsd: '3000', valueUsd: '6000' };
    expect(await store.saveBalances(address, [eth, { ...eth, asset: TOKEN, quantity: '5' }])).toBe(2);
    expect(await store.saveBalances(address, [eth])).toBe(1);
    const balances = await handle.db
      .select()
      .from(schema.trackedBalances)
      .where(eq(schema.trackedBalances.address, address));
    expect(balances.map((b) => [b.asset, b.quantity])).toEqual([[ETH, '2']]);
    expect(await store.balances(address)).toEqual(new Map([[BASE, new Map([[ETH, '2']])]]));

    await store.recordError(address, BASE, 'rpc down');
    await store.recordError(address, null, 'balances down');
    const [sync] = await handle.db.select().from(schema.trackedSync).where(eq(schema.trackedSync.address, address));
    expect(sync?.lastError).toBe('rpc down');
    expect((await followedState(address))?.sync.get(BASE)?.failing).toBe(true);
    const [state] = await handle.db
      .select()
      .from(schema.trackedAddresses)
      .where(eq(schema.trackedAddresses.address, address));
    expect(state?.evmError).toBe('balances down');
  });
});
