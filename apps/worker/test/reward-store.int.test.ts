import { randomUUID } from 'node:crypto';
import { amount, assetId, decimal, evmChainId, type ClaimableReward } from '@defigents/core';
import { createDatabase, schema, withTenant, type DatabaseHandle } from '@defigents/db';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { PostgresRewardStore } from '../src/reward-store.ts';

const EVM_ADDRESS = '0xd8da6bf26964af9d7eed9e03e53415d37aa96045';
const ETHEREUM = evmChainId(1);

let handle: DatabaseHandle;
let store: PostgresRewardStore;
let tenantId: string;
let walletId: string;

const reward = (token: string, claimable: bigint): ClaimableReward => ({
  chainId: ETHEREUM,
  assetId: assetId(ETHEREUM, 'erc20', token),
  symbol: 'ZARP',
  claimable: amount(claimable, 18),
  pending: amount(25n * 10n ** 16n, 18),
  priceUsd: decimal('0.05'),
});

const rows = () =>
  withTenant(handle.db, { tenantId }, (tx) =>
    tx
      .select({ assetId: schema.claimableRewards.assetId, claimable: schema.claimableRewards.claimable })
      .from(schema.claimableRewards),
  );

beforeAll(async () => {
  handle = createDatabase({ connectionString: inject('appUrl') });
  store = new PostgresRewardStore(handle.db);
  tenantId = randomUUID();
  walletId = await withTenant(handle.db, { tenantId }, async (tx) => {
    await tx.insert(schema.tenants).values({ id: tenantId, name: 'reward test' });
    const [evm] = await tx
      .insert(schema.wallets)
      .values([
        { tenantId, namespace: 'eip155', address: EVM_ADDRESS, label: 'public' },
        { tenantId, namespace: 'solana', address: 'CYaM6djsbfQCL9d7zqwqKuThktWaHCzDTD7KnWgs6Est', label: 'sol' },
      ])
      .returning({ id: schema.wallets.id });
    if (!evm) throw new Error('wallet not inserted');
    return evm.id;
  });
});

afterAll(async () => {
  await handle.close();
});

describe('PostgresRewardStore', () => {
  it('reads only the EVM wallets', async () => {
    const mine = (await store.targets()).filter((t) => t.tenantId === tenantId);
    expect(mine).toEqual([{ tenantId, walletId, address: EVM_ADDRESS }]);
  });

  it('replaces what a wallet has waiting, in exact base units', async () => {
    const target = { tenantId, walletId, address: EVM_ADDRESS };
    const a = '0x' + 'a'.repeat(40);
    const b = '0x' + 'b'.repeat(40);
    await store.save(target, 'merkl', [reward(a, 1_930_798_206_241n), reward(b, 1n)]);
    expect(await rows()).toHaveLength(2);
    await store.save(target, 'merkl', [reward(a, 3n * 10n ** 30n)]);
    expect(await rows()).toEqual([{ assetId: `eip155:1/erc20:${a}`, claimable: '3000000000000000000000000000000' }]);
    await store.save(target, 'merkl', []);
    expect(await rows()).toEqual([]);
  });
});
