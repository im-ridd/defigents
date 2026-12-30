import { randomUUID } from 'node:crypto';
import { DEPOSIT_SWAP_COINS, depositSwapCoin } from '@defigents/core';
import {
  acceptSwapReferral,
  createDatabase,
  ownSwapReferrals,
  saveSwapReferrer,
  schema,
  withTenant,
  withUser,
  type DatabaseHandle,
} from '@defigents/db';
import { afterAll, beforeAll, expect, inject, it } from 'vitest';
import { bookSwapReferrals } from '../src/jobs/swap-referrals.ts';
import { PostgresReferralStore } from '../src/swap-referral-store.ts';

const [inviter, guest, tenantId] = [randomUUID(), randomUUID(), randomUUID()];
let handle: DatabaseHandle;

beforeAll(async () => {
  handle = createDatabase({ connectionString: inject('appUrl') });
  for (const id of [inviter, guest]) {
    await withUser(handle.db, id, (tx) => tx.insert(schema.users).values({ id, displayName: 'referrals test' }));
  }
  const payoutAddress = '0x52908400098527886E0F7030069857D2E4169EE7';
  await withUser(handle.db, inviter, (tx) =>
    saveSwapReferrer(tx, { userId: inviter, code: 'worker22', payoutAddress }),
  );
  await withUser(handle.db, guest, (tx) => acceptSwapReferral(tx, 'worker22'));
  await withTenant(handle.db, { tenantId, userId: guest }, async (tx) => {
    await tx.insert(schema.tenants).values({ id: tenantId, name: 'referrals test' });
    const [swap] = await tx
      .insert(schema.depositSwaps)
      .values({
        tenantId,
        createdBy: guest,
        provider: 'jupiter',
        sellAsset: DEPOSIT_SWAP_COINS.sol.asset,
        buyAsset: DEPOSIT_SWAP_COINS.usdcSolana.asset,
        sellAmount: '1000000000',
        expectedBuy: '100000000',
        minBuy: '99000000',
        recipient: 'to',
        refundTo: 'back',
        depositAddress: 'deposit',
        depositBefore: new Date(),
        reference: 'ref',
        proof: '{}',
      })
      .returning({ id: schema.depositSwaps.id });
    if (!swap) throw new Error('not saved');
    await tx.insert(schema.depositSwapProgress).values({ swapId: swap.id, tenantId, stage: 'delivered' });
  });
});

afterAll(async () => {
  await handle.close();
});

it('writes a delivered swap in the book of who invited, once', async () => {
  const prices = { getPrices: () => Promise.reject(new Error('no price is needed without a fee')) };
  const deps = { store: new PostgresReferralStore(handle.db), coin: depositSwapCoin, prices };
  expect(await bookSwapReferrals(deps)).toBe(1);
  expect(await bookSwapReferrals(deps)).toBe(0);
  const mine = await withUser(handle.db, inviter, ownSwapReferrals);
  expect(mine).toMatchObject({ swaps: 1, owedUsd: '0.000000', payments: [] });
});
