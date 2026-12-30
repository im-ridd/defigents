import { randomUUID } from 'node:crypto';
import { decimal, DEPOSIT_SWAP_COINS } from '@defigents/core';
import { createDatabase, schema, withTenant, type DatabaseHandle } from '@defigents/db';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, expect, inject, it } from 'vitest';
import { PostgresOwnSwapCostStore } from '../src/own-swap-cost-store.ts';

const { depositSwaps, depositSwapTransactions: sent } = schema;
const { usdcArbitrum, ethArbitrum } = DEPOSIT_SWAP_COINS;
const tenantId = randomUUID();
let handle: DatabaseHandle;
let transactionId: number;

beforeAll(async () => {
  handle = createDatabase({ connectionString: inject('appUrl') });
  await withTenant(handle.db, { tenantId }, async (tx) => {
    await tx.insert(schema.tenants).values({ id: tenantId, name: 'costs test' });
    const [swap] = await tx
      .insert(depositSwaps)
      .values({
        tenantId,
        provider: 'kyberswap',
        sellAsset: usdcArbitrum.asset,
        buyAsset: ethArbitrum.asset,
        sellAmount: '30000000',
        expectedBuy: '2',
        minBuy: '1',
        recipient: 'to',
        refundTo: 'back',
        depositAddress: 'deposit',
        depositBefore: new Date(),
        reference: 'ref',
        proof: '{}',
      })
      .returning({ id: depositSwaps.id });
    const row = { tenantId, swapId: swap?.id ?? '', purpose: 'fee', amount: '120000', fee: '9', hash: '0x1' };
    const at = new Date();
    const [added] = await tx
      .insert(sent)
      .values({ ...row, signed: '0x2', status: 'confirmed', sentAt: at, endedAt: at })
      .returning({ id: sent.id });
    transactionId = added?.id ?? 0;
  });
});

afterAll(async () => {
  await handle.close();
});

it('gives each transaction out until its cost is written down', async () => {
  const store = new PostgresOwnSwapCostStore(handle.db);
  const ref = { tenantId, transactionId };
  expect(await store.due(100)).toContainEqual(ref);
  expect(await store.read(ref)).toEqual({
    chain: 'eip155:42161',
    sell: usdcArbitrum.asset,
    purpose: 'fee',
    status: 'confirmed',
    amount: 120_000n,
    hash: '0x1',
  });
  // More wei than a JSON number can hold, and less than a hundredth of a cent.
  const paid = 1_234_567_890_123_456_789n;
  await store.save(ref, { paid, paidUsd: decimal('0.000004'), amountUsd: decimal('0.12') });
  expect(await store.due(100)).not.toContainEqual(ref);
  const [saved] = await withTenant(handle.db, { tenantId }, (tx) =>
    tx.select().from(sent).where(eq(sent.id, transactionId)),
  );
  expect(saved).toMatchObject({ paid: String(paid), paidUsd: '0.000004000000', amountUsd: '0.120000000000' });
  expect(await store.read({ ...ref, tenantId: randomUUID() })).toBeUndefined();
});
