import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DatabaseHandle } from '../src/client.ts';
import { withTenant, withUser } from '../src/context.ts';
import {
  chooseSwapFee,
  chooseSwapProvider,
  depositSwapsDue,
  swapKeepBps,
  swapProvidersOff,
} from '../src/deposit-swaps.ts';
import { depositSwapProgress, depositSwaps, swapFeeChoices, swapProviderChoices } from '../src/schema/index.ts';
import { appDatabase, createWorkspace, expectDbRefusal, type Workspace } from './helpers.ts';

let app: DatabaseHandle;
let alice: Workspace;
let bob: Workspace;

beforeAll(async () => {
  app = appDatabase();
  alice = await createWorkspace(app.db, 'Alice deposit swaps');
  bob = await createWorkspace(app.db, 'Bob deposit swaps');
});

afterAll(async () => {
  await app.close();
});

const swapOf = (ws: Workspace) => ({
  tenantId: ws.tenantId,
  provider: 'relay',
  sellAsset: 'BTC',
  buyAsset: 'ETH',
  sellAmount: '2000000',
  // More wei than a JSON number can hold.
  expectedBuy: '623456789012345678',
  minBuy: '617000000000000001',
  recipient: 'to',
  refundTo: 'back',
  depositAddress: 'deposit',
  depositBefore: new Date('2026-12-29T13:00:00Z'),
  reference: 'ref',
  proof: '{}',
});

describe('swaps opened with a deposit address (ADR 0056)', () => {
  it('are seen by their workspace only, exactly as written', async () => {
    await withTenant(app.db, alice, (tx) => tx.insert(depositSwaps).values(swapOf(alice)));
    const seen = (ws: Workspace) => withTenant(app.db, ws, (tx) => tx.select().from(depositSwaps));
    expect(await seen(alice)).toMatchObject([{ ...swapOf(alice), appFeeBps: 0 }]);
    expect(await seen(bob)).toEqual([]);
    await expectDbRefusal(
      withTenant(app.db, bob, (tx) => tx.insert(depositSwaps).values(swapOf(alice))),
      /row-level security/,
    );
  });

  it('can never be changed or removed', async () => {
    await expectDbRefusal(
      withTenant(app.db, alice, (tx) => tx.update(depositSwaps).set({ depositAddress: 'thief' })),
      /permission denied/,
    );
    await expectDbRefusal(
      withTenant(app.db, alice, (tx) => tx.delete(depositSwaps)),
      /permission denied/,
    );
  });

  it('refuse a fee of ours, amounts that do not hold together and the same coin twice', async () => {
    const wrong = [{ appFeeBps: 100 }, { minBuy: '0' }, { minBuy: '700000000000000000' }, { buyAsset: 'BTC' }];
    for (const change of wrong) {
      await expectDbRefusal(
        withTenant(app.db, alice, (tx) => tx.insert(depositSwaps).values({ ...swapOf(alice), ...change })),
        /check constraint/,
      );
    }
  });
});

describe('where a swap stands', () => {
  const open = (ws: Workspace, nextLookAt: Date): Promise<string> =>
    withTenant(app.db, ws, async (tx) => {
      const [swap] = await tx.insert(depositSwaps).values(swapOf(ws)).returning({ id: depositSwaps.id });
      if (!swap) throw new Error('not saved');
      await tx.insert(depositSwapProgress).values({ swapId: swap.id, tenantId: ws.tenantId, nextLookAt });
      return swap.id;
    });

  it('belongs to the workspace of its swap, and is found when it is time to look', async () => {
    const due = await open(alice, new Date('2026-12-01T12:00:00Z'));
    const later = await open(alice, new Date(Date.now() + 3_600_000));
    const found = await depositSwapsDue(app.db, 100);
    expect(found).toContainEqual({ tenantId: alice.tenantId, swapId: due });
    expect(found.map((f) => f.swapId)).not.toContain(later);
    expect(await withTenant(app.db, bob, (tx) => tx.select().from(depositSwapProgress))).toEqual([]);
    // Bob cannot follow a swap of Alice's as his own.
    await expectDbRefusal(
      withTenant(app.db, bob, (tx) => tx.insert(depositSwapProgress).values({ swapId: due, tenantId: bob.tenantId })),
      /duplicate key|foreign key/,
    );
  });

  it('moves on, and can be neither removed nor given to another swap', async () => {
    const swapId = await open(alice, new Date('2026-12-01T12:00:00Z'));
    await withTenant(app.db, alice, (tx) =>
      tx
        .update(depositSwapProgress)
        .set({ stage: 'delivered', nextLookAt: null })
        .where(eq(depositSwapProgress.swapId, swapId)),
    );
    expect((await depositSwapsDue(app.db, 100)).map((f) => f.swapId)).not.toContain(swapId);
    await expectDbRefusal(
      withTenant(app.db, alice, (tx) => tx.update(depositSwapProgress).set({ stage: 'lost' })),
      /check constraint/,
    );
    for (const refused of [
      withTenant(app.db, alice, (tx) => tx.update(depositSwapProgress).set({ swapId: alice.tenantId })),
      withTenant(app.db, alice, (tx) => tx.delete(depositSwapProgress)),
    ]) {
      await expectDbRefusal(refused, /permission denied/);
    }
  });
});

describe('what we keep of a swap', () => {
  it('is 1% until the operator chooses, and nobody else can', async () => {
    const before = await swapKeepBps(app.db);
    expect(before).toBe(100);
    const choose = (ws: Workspace, bps: number) => withUser(app.db, ws.userId, (tx) => chooseSwapFee(tx, bps));
    expect(await choose(bob, 5)).toBe(false);
    await expectDbRefusal(app.db.insert(swapFeeChoices).values({ keepBps: 5 }), /permission denied/);
    expect(await swapKeepBps(app.db)).toBe(before);
  });
});

describe('the providers the platform chooses from', () => {
  it('are all on until the operator chooses, and nobody else can', async () => {
    expect(await swapProvidersOff(app.db)).toEqual([]);
    expect(await withUser(app.db, bob.userId, (tx) => chooseSwapProvider(tx, 'relay', false))).toBe(false);
    const row = { provider: 'relay', enabled: false };
    await expectDbRefusal(app.db.insert(swapProviderChoices).values(row), /permission denied/);
    expect(await swapProvidersOff(app.db)).toEqual([]);
  });
});
