import { randomUUID } from 'node:crypto';
import { DEPOSIT_SWAP_COINS, WAITING_DEPOSIT_SWAP } from '@defigents/core';
import { createDatabase, schema, withTenant, type DatabaseHandle } from '@defigents/db';
import { telegramMember, type TelegramMember } from '@defigents/db/testing/telegram';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import type { NewTransaction, OwnSwapLook } from '../src/own-swap-store.ts';
import { PostgresOwnSwapStore } from '../src/postgres-own-swap-store.ts';

const NOW = new Date('2026-12-30T12:00:00Z');
const tenantId = randomUUID();
const swapId = randomUUID();
const ref = { tenantId, swapId };
const { usdcArbitrum, ethArbitrum } = DEPOSIT_SWAP_COINS;

let handle: DatabaseHandle;
let member: TelegramMember;
let store: PostgresOwnSwapStore;

const LOOK: OwnSwapLook = {
  progress: { ...WAITING_DEPOSIT_SWAP, stage: 'swapping', received: 30_000_000n },
  changed: true,
  seenAt: NOW,
  missedAt: null,
  ignored: 0n,
  at: NOW,
  nextStepAt: new Date(NOW.getTime() + 5000),
};
const SWAP: NewTransaction = {
  purpose: 'swap',
  provider: 'kyberswap',
  amount: 30_000_000n,
  fee: 7n,
  // More wei than a JSON number can hold.
  before: 1_234_567_890_123_456_789n,
  hash: '0xhash',
  signed: '0xsigned',
};

const open = (id: string, run: Partial<typeof schema.depositSwapRuns.$inferInsert>): Promise<void> =>
  withTenant(handle.db, { tenantId }, async (tx) => {
    await tx.insert(schema.depositSwaps).values({
      id,
      tenantId,
      provider: 'kyberswap',
      sellAsset: usdcArbitrum.asset,
      buyAsset: ethArbitrum.asset,
      sellAmount: '30000000',
      expectedBuy: '9900000000000000',
      minBuy: '9800000000000000',
      seconds: 60,
      recipient: 'to',
      refundTo: 'back',
      depositAddress: 'deposit',
      depositBefore: new Date(NOW.getTime() + 1_800_000),
      reference: id,
      proof: '{}',
    });
    await tx.insert(schema.depositSwapProgress).values({ swapId: id, tenantId, nextLookAt: null });
    await tx.insert(schema.depositSwapRuns).values({
      swapId: id,
      tenantId,
      expiresAt: new Date(NOW.getTime() + 3_600_000),
      watchUntil: new Date(NOW.getTime() + 30 * 24 * 3_600_000),
      ...run,
    });
  });

beforeAll(async () => {
  handle = createDatabase({ connectionString: inject('appUrl') });
  store = new PostgresOwnSwapStore(handle.db);
  await withTenant(handle.db, { tenantId }, (tx) =>
    tx.insert(schema.tenants).values({ id: tenantId, name: 'own swaps test' }),
  );
  await open(swapId, { nextStepAt: NOW, gasKept: '40000', keptTo: 'our wallet' });
  member = await telegramMember(handle.db, tenantId);
});

afterAll(async () => {
  await handle.close();
});

describe('the swaps through addresses of ours in the database', () => {
  it('are read as they were agreed', async () => {
    const swap = await store.read(ref);
    expect(swap).toMatchObject({
      provider: 'kyberswap',
      minBuy: 9_800_000_000_000_000n,
      known: WAITING_DEPOSIT_SWAP,
      run: {
        id: swapId,
        chain: 'eip155:42161',
        seenAt: null,
        ignored: 0n,
        transactions: [],
        keeps: { amount: 40_000n, to: 'our wallet' },
        repays: 0n,
      },
    });
    expect(swap?.coin(usdcArbitrum.asset)?.symbol).toBe('USDC');
    expect(await store.read({ ...ref, swapId: randomUUID() })).toBeUndefined();
  });

  it('tell our fee from the gas when each goes its own way', async () => {
    const kept = { nextStepAt: null, gasKept: '40000', feeKept: '300000', keptTo: 'our wallet' };
    const [apart, together] = [randomUUID(), randomUUID()];
    await open(apart, { ...kept, feeTo: 'operator' });
    await open(together, kept);
    const runOf = async (id: string) => (await store.read({ ...ref, swapId: id }))?.run;
    expect(await runOf(apart)).toMatchObject({ keeps: { amount: 300_000n, to: 'operator' }, repays: 40_000n });
    // As all of them were before, and as they still are without a wallet of the operator.
    expect(await runOf(together)).toMatchObject({ keeps: { amount: 340_000n, to: 'our wallet' }, repays: 0n });
  });

  it('write a transaction down with where the swap stands, one at a time', async () => {
    const alert = {
      kind: 'swap.progress',
      data: {
        news: 'received',
        service: 'KyberSwap',
        sent: '30 USDC on Arbitrum',
        promised: '0.0099 ETH on Arbitrum',
        arrived: null,
        refunded: null,
        trouble: null,
      },
    } as const;
    const id = await store.save(ref, LOOK, alert, SWAP);
    expect(id).toBeTypeOf('number');
    const other = { ...LOOK, progress: { ...LOOK.progress, stage: 'refunding' as const } };
    await expect(store.save(ref, other, undefined, { ...SWAP, purpose: 'refund' })).rejects.toThrow();
    const swap = await store.read(ref);
    // Nothing of the second look was kept.
    expect(swap?.known.stage).toBe('swapping');
    // Who swapped is written down for the records: the next step does not need it.
    const { provider, ...read } = SWAP;
    expect(swap?.run).toMatchObject({ seenAt: NOW, transactions: [{ ...read, status: 'pending', sentAt: NOW }] });
    const { depositSwapTransactions: sent } = schema;
    const rows = await withTenant(handle.db, { tenantId }, (tx) =>
      tx.select({ provider: sent.provider }).from(sent).where(eq(sent.swapId, swapId)),
    );
    expect(rows).toEqual([{ provider }]);
    await store.ended(ref, id ?? 0, 'confirmed', NOW);
    expect((await store.read(ref))?.run.transactions).toMatchObject([{ id, status: 'confirmed', endedAt: NOW }]);
    expect(await member.told()).toHaveLength(1);
  });

  it('tell what held them up, counted and not repeated', async () => {
    const hitch = { step: 'swap', reason: 'price-moved', message: 'x'.repeat(400) };
    const later = new Date(NOW.getTime() + 15_000);
    await store.note(ref, hitch, NOW);
    await store.note(ref, { ...hitch, message: 'still less' }, later);
    await store.note(ref, { ...hitch, step: 'gas' }, NOW);
    const { depositSwapHitches: hitches } = schema;
    const rows = await withTenant(handle.db, { tenantId }, (tx) =>
      tx.select().from(hitches).where(eq(hitches.swapId, swapId)).orderBy(hitches.step),
    );
    expect(rows).toMatchObject([
      { step: 'gas', times: 1, message: 'x'.repeat(300) },
      { step: 'swap', times: 2, message: 'still less', firstAt: NOW, lastAt: later },
    ]);
  });

  it('are given out when their time comes', async () => {
    const mine = async () => (await store.claim(100)).filter((found) => found.swapId === swapId);
    // The database reads its own clock, which may lag behind this one.
    await store.later(ref, new Date(Date.now() - 60_000));
    expect(await mine()).toEqual([ref]);
    expect(await mine()).toEqual([]);
    await store.save(ref, { ...LOOK, changed: false, nextStepAt: null }, undefined, undefined);
    const [run] = await withTenant(handle.db, { tenantId }, (tx) =>
      tx.select().from(schema.depositSwapRuns).where(eq(schema.depositSwapRuns.swapId, swapId)),
    );
    expect(run?.nextStepAt).toBeNull();
    expect(await mine()).toEqual([]);
  });
});
