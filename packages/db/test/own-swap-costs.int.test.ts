import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DatabaseHandle } from '../src/client.ts';
import { withTenant, withUser } from '../src/context.ts';
import { ownSwapCostsDue, ownSwapLedger } from '../src/deposit-swaps.ts';
import {
  depositSwapHitches,
  depositSwapProgress,
  depositSwapRuns,
  depositSwaps,
  depositSwapTransactions,
} from '../src/schema/index.ts';
import { appDatabase, createWorkspace, expectDbRefusal, ownerClient, type Workspace } from './helpers.ts';

const SEEN = new Date('2026-12-30T12:00:00Z');

let app: DatabaseHandle;
let owner: pg.Client;
let operator: Workspace;
let alice: Workspace;
let bob: Workspace;

beforeAll(async () => {
  app = appDatabase();
  owner = await ownerClient();
  [operator, alice, bob] = [
    await createWorkspace(app.db, 'Operator costs'),
    await createWorkspace(app.db, 'Alice costs'),
    await createWorkspace(app.db, 'Bob costs'),
  ];
  // As the first account of the platform is told from the others (ADR 0031).
  await owner.query(
    `INSERT INTO bootstrap_tokens (token_hash, expires_at, used_at, used_by) VALUES ($1, now(), now(), $2)`,
    [randomUUID(), operator.userId],
  );
});

afterAll(async () => {
  await owner.end();
  await app.close();
});

/** A swap of Alice's through an address of ours. */
const open = (seenAt: Date | null): Promise<string> =>
  withTenant(app.db, alice, async (tx) => {
    const [swap] = await tx
      .insert(depositSwaps)
      .values({
        tenantId: alice.tenantId,
        provider: 'kyberswap',
        sellAsset: 'USDC',
        buyAsset: 'ETH',
        sellAmount: '30000000',
        expectedBuy: '2',
        minBuy: '1',
        recipient: 'to',
        refundTo: 'back',
        depositAddress: 'deposit',
        depositBefore: SEEN,
        reference: 'ref',
        proof: '{}',
      })
      .returning({ id: depositSwaps.id });
    if (!swap) throw new Error('not saved');
    const ids = { swapId: swap.id, tenantId: alice.tenantId };
    await tx.insert(depositSwapProgress).values({ ...ids, stage: 'swapping', seenAt, nextLookAt: null });
    await tx.insert(depositSwapRuns).values({ ...ids, expiresAt: SEEN, watchUntil: SEEN, nextStepAt: null });
    return swap.id;
  });

const sent = (swapId: string, status: 'confirmed' | 'dropped' | 'pending', hash: string): Promise<number> =>
  withTenant(app.db, alice, async (tx) => {
    const [row] = await tx
      .insert(depositSwapTransactions)
      .values({
        tenantId: alice.tenantId,
        swapId,
        purpose: 'swap',
        provider: 'kyberswap',
        amount: '1',
        fee: '9',
        hash,
        signed: 'secret bytes',
        status,
        sentAt: new Date(),
        endedAt: status === 'pending' ? null : new Date(),
      })
      .returning({ id: depositSwapTransactions.id });
    return row?.id ?? 0;
  });

const save = (ws: Workspace, id: number, paid: string): Promise<unknown> =>
  withTenant(app.db, ws, (tx) =>
    tx.update(depositSwapTransactions).set({ paid, paidUsd: '0.0004' }).where(eq(depositSwapTransactions.id, id)),
  );

describe('what the swaps through our addresses cost', () => {
  it('is still to be read for what reached the chain, until it is written down', async () => {
    const swapId = await open(SEEN);
    const [done, lost, going] = [
      await sent(swapId, 'confirmed', '0x1'),
      await sent(swapId, 'dropped', '0x2'),
      await sent(swapId, 'pending', '0x3'),
    ];
    const due = async () => (await ownSwapCostsDue(app.db, 100)).map((ref) => ref.transactionId);
    expect(await ownSwapCostsDue(app.db, 100)).toContainEqual({ tenantId: alice.tenantId, transactionId: done });
    expect(await due()).not.toContain(lost);
    expect(await due()).not.toContain(going);
    // Another workspace changes nothing, and what never reached the chain cost nothing.
    await save(bob, done, '7');
    expect(await due()).toContain(done);
    await expectDbRefusal(save(alice, lost, '7'), /check constraint/);
    await save(alice, done, '7');
    expect(await due()).not.toContain(done);
  });

  it('is read whole by the operator only, without the signed bytes', async () => {
    const swapId = await open(SEEN);
    await open(null);
    await save(alice, await sent(swapId, 'confirmed', '0x4'), '7');
    const hitch = { tenantId: alice.tenantId, swapId, step: 'swap', reason: 'price-moved', message: 'less' };
    await withTenant(app.db, alice, (tx) =>
      tx.insert(depositSwapHitches).values({ ...hitch, firstAt: SEEN, lastAt: SEEN }),
    );
    const read = (ws: Workspace) => withUser(app.db, ws.userId, (tx) => ownSwapLedger(tx, 100));
    expect(await read(alice)).toEqual([]);
    const lines = await read(operator);
    // One nobody sent anything to is not there.
    expect(lines.every((line) => line.seenAt !== null)).toBe(true);
    const line = lines.find((l) => l.swapId === swapId);
    expect(line).toMatchObject({ seenAt: SEEN, stage: 'swapping', sellAmount: '30000000', fromGasWallet: false });
    expect(line?.transactions).toMatchObject([{ purpose: 'swap', status: 'confirmed', hash: '0x4', amountUsd: null }]);
    expect(line?.transactions[0]?.paidUsd).toBe('0.000400000000');
    expect(line?.hitches).toMatchObject([{ step: 'swap', reason: 'price-moved', times: 1 }]);
    expect(JSON.stringify(lines)).not.toContain('secret');
  });

  it('keeps the notes on what held a swap up inside its workspace', async () => {
    const swapId = await open(SEEN);
    const note = (ws: Workspace) =>
      withTenant(app.db, ws, (tx) =>
        tx.insert(depositSwapHitches).values({
          tenantId: ws.tenantId,
          swapId,
          step: 'look',
          reason: 'signer-away',
          message: 'locked',
          firstAt: SEEN,
          lastAt: SEEN,
        }),
      );
    await expectDbRefusal(note(bob), /foreign key/);
    await note(alice);
    expect(await withTenant(app.db, bob, (tx) => tx.select().from(depositSwapHitches))).toEqual([]);
    await expectDbRefusal(
      withTenant(app.db, alice, (tx) => tx.delete(depositSwapHitches)),
      /permission denied/,
    );
  });
});
