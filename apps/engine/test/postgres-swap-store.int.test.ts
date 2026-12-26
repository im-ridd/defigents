import { randomUUID } from 'node:crypto';
import { decimal } from '@defigents/core';
import { createDatabase, schema, withTenant, type DatabaseHandle } from '@defigents/db';
import { telegramMember, type TelegramMember } from '@defigents/db/testing/telegram';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { PostgresSwapStore } from '../src/postgres-swap-store.ts';
import type { WalletRef } from '../src/store.ts';
import { T0 } from './fakes.ts';

const USDC = 'eip155:42161/erc20:0xaf88d065e77c8cc2239327c5edb3a432268e5831';
const ETH = 'eip155:42161/slip44:60';

let handle: DatabaseHandle;
let store: PostgresSwapStore;
let ref: WalletRef;
let member: TelegramMember;

async function insertSwap(createdAt: Date): Promise<string> {
  const [row] = await withTenant(handle.db, ref, (tx) =>
    tx
      .insert(schema.swapOrders)
      .values({
        tenantId: ref.tenantId,
        walletId: ref.walletId,
        chain: 'eip155:42161',
        sellAsset: USDC,
        buyAsset: ETH,
        sellAmount: '100000000',
        minBuy: '30000000000000000',
        quotedBuy: '30150000000000000',
        slippageBps: 50,
        expiresAt: new Date(T0.getTime() + 900_000),
        createdAt,
      })
      .returning({ id: schema.swapOrders.id }),
  );
  if (!row) throw new Error('swap not inserted');
  return row.id;
}

beforeAll(async () => {
  handle = createDatabase({ connectionString: inject('appUrl') });
  store = new PostgresSwapStore(handle.db);
  const tenantId = randomUUID();
  const walletId = await withTenant(handle.db, { tenantId }, async (tx) => {
    await tx.insert(schema.tenants).values({ id: tenantId, name: 'swap test' });
    const [row] = await tx
      .insert(schema.managedWallets)
      .values({
        tenantId,
        name: 'Trading',
        goal: 'trading',
        origin: 'created',
        state: 'active',
        evmAddress: '0x00000000000000000000000000000000000e0003',
        confirmedAt: new Date(),
      })
      .returning({ id: schema.managedWallets.id });
    if (!row) throw new Error('wallet not inserted');
    return row.id;
  });
  ref = { tenantId, walletId };
  member = await telegramMember(handle.db, tenantId);
});

afterAll(async () => {
  await handle.close();
});

describe('PostgresSwapStore', () => {
  it('moves a swap through approval, sending and its end, each step once', async () => {
    const second = await insertSwap(new Date(T0.getTime() + 1000));
    const first = await insertSwap(T0);
    const live = await store.liveSwaps(ref);
    expect(live.map((s) => s.id)).toEqual([first, second]);
    expect(live[0]).toMatchObject({ amount: 100_000_000n, minBuy: 30_000_000_000_000_000n, status: 'pending' });

    expect(await store.approving(ref, first, '0xa', T0)).toBe(true);
    expect(await store.approving(ref, first, '0xa', T0)).toBe(false);
    expect(await store.backToPending(ref, first)).toBe(true);
    const sent = { hash: '0xb', sentAt: T0, provider: 'kyberswap', router: '0xr', routeMinBuy: 31n, fee: 7n };
    expect(await store.sent(ref, first, sent)).toBe(true);
    expect(await store.sent(ref, first, sent)).toBe(false);
    expect((await store.liveSwaps(ref))[0]).toMatchObject({
      status: 'sent',
      approveTxHash: '0xa',
      txHash: '0xb',
      sentAt: T0,
    });

    expect(await store.finish(ref, first, { status: 'confirmed', reason: null })).toBe(true);
    expect(await store.finish(ref, first, { status: 'failed', reason: 'late' })).toBe(false);
    expect(await store.finish(ref, second, { status: 'cancelled', reason: null })).toBe(true);
    expect((await member.told()).map((a) => a.data)).toMatchObject([{ stage: 'confirmed' }, { stage: 'cancelled' }]);
    expect(await store.liveSwaps(ref)).toEqual([]);
    const [row] = await withTenant(handle.db, ref, (tx) =>
      tx.select().from(schema.swapOrders).where(eq(schema.swapOrders.id, first)),
    );
    expect(row).toMatchObject({ status: 'confirmed', routeMinBuy: '31', fee: '7', provider: 'kyberswap' });
    expect(row?.finishedAt).toBeInstanceOf(Date);
  });

  it('fires an armed order and arms it again after a miss, each step once (3-9)', async () => {
    const [inserted] = await withTenant(handle.db, ref, (tx) =>
      tx
        .insert(schema.swapOrders)
        .values({
          tenantId: ref.tenantId,
          walletId: ref.walletId,
          chain: 'eip155:42161',
          sellAsset: ETH,
          buyAsset: USDC,
          sellAmount: '100000000000000000',
          minBuy: '298500000',
          quotedBuy: '300000000',
          slippageBps: 50,
          status: 'armed',
          kind: 'stop-loss',
          triggerPrice: '3000',
          worstPrice: '2985',
          expiresAt: new Date(T0.getTime() + 86_400_000),
        })
        .returning({ id: schema.swapOrders.id }),
    );
    const id = inserted?.id ?? '';
    const [armed] = await store.liveSwaps(ref);
    // The chain's coin has no row in the test's assets: its decimals are known anyway.
    expect(armed).toMatchObject({
      status: 'armed',
      sellDecimals: 18,
      trigger: { kind: 'stop-loss', price: '3000', missedAt: null },
    });
    expect(await store.trigger(ref, id, decimal('2999.5'), T0)).toBe(true);
    expect(await store.trigger(ref, id, decimal('2999.5'), T0)).toBe(false);
    expect(await store.rearm(ref, id, T0)).toBe(true);
    expect((await store.liveSwaps(ref))[0]).toMatchObject({ status: 'armed', trigger: { missedAt: T0 } });
    const [row] = await withTenant(handle.db, ref, (tx) =>
      tx.select().from(schema.swapOrders).where(eq(schema.swapOrders.id, id)),
    );
    expect(row).toMatchObject({ triggeredAt: T0, triggeredPrice: '2999.5', missedAt: T0 });
    expect(await store.finish(ref, id, { status: 'cancelled', reason: null })).toBe(true);
  });
});
