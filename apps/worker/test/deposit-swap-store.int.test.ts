import { randomUUID } from 'node:crypto';
import { DEPOSIT_SWAP_COINS, depositSwapCoin, WAITING_DEPOSIT_SWAP } from '@defigents/core';
import { createDatabase, schema, withTenant, type DatabaseHandle } from '@defigents/db';
import { telegramMember, type TelegramMember } from '@defigents/db/testing/telegram';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { PostgresDepositSwapStore } from '../src/deposit-swap-store.ts';
import { followDepositSwaps } from '../src/jobs/deposit-swap-follow.ts';

const NOW = new Date('2026-12-20T12:00:00Z');
const tenantId = randomUUID();
const swapId = randomUUID();

let handle: DatabaseHandle;
let member: TelegramMember;
let store: PostgresDepositSwapStore;

beforeAll(async () => {
  handle = createDatabase({ connectionString: inject('appUrl') });
  store = new PostgresDepositSwapStore(handle.db);
  await withTenant(handle.db, { tenantId }, async (tx) => {
    await tx.insert(schema.tenants).values({ id: tenantId, name: 'deposit swaps test' });
    await tx.insert(schema.depositSwaps).values({
      id: swapId,
      tenantId,
      provider: 'relay',
      sellAsset: DEPOSIT_SWAP_COINS.btc.asset,
      buyAsset: DEPOSIT_SWAP_COINS.eth.asset,
      sellAmount: '2000000',
      expectedBuy: '623456789012345678',
      minBuy: '617000000000000001',
      recipient: 'to',
      refundTo: 'back',
      depositAddress: 'deposit',
      depositBefore: new Date('2026-12-20T13:00:00Z'),
      reference: 'ref',
      proof: '{}',
    });
    await tx.insert(schema.depositSwapProgress).values({ swapId, tenantId });
  });
  member = await telegramMember(handle.db, tenantId);
});

afterAll(async () => {
  await handle.close();
});

describe('the swaps with a deposit address in the database', () => {
  it('are followed to their end, each step saved with its message', async () => {
    const stages = ['received', 'swapping', 'delivered'] as const;
    const left = [...stages];
    const relay = {
      id: 'relay',
      progress: () => {
        const stage = left.shift() ?? 'delivered';
        const delivered = stage === 'delivered' ? 620_000_000_000_000_001n : null;
        return Promise.resolve({ ...WAITING_DEPOSIT_SWAP, stage, delivered, depositTx: 'hash' });
      },
    };
    const mine = {
      due: () => Promise.resolve([{ tenantId, swapId }]),
      read: store.read.bind(store),
      save: store.save.bind(store),
    };
    expect(await store.due(100)).toContainEqual({ tenantId, swapId });
    while (left.length > 0) {
      await followDepositSwaps({
        store: mine,
        followers: [relay],
        coin: depositSwapCoin,
        clock: { now: () => NOW.getTime() },
      });
    }
    const [row] = await withTenant(handle.db, { tenantId }, (tx) =>
      tx.select().from(schema.depositSwapProgress).where(eq(schema.depositSwapProgress.swapId, swapId)),
    );
    expect(row).toMatchObject({
      stage: 'delivered',
      delivered: '620000000000000001',
      depositTx: 'hash',
      seenAt: NOW,
      changedAt: NOW,
      readAt: NOW,
      nextLookAt: null,
    });
    expect(await store.due(100)).not.toContainEqual({ tenantId, swapId });
    const told = await member.told();
    expect(told).toHaveLength(2);
    expect(new Set(told.map((alert) => (alert.data as { news: string }).news))).toEqual(
      new Set(['received', 'delivered']),
    );
  });
});
