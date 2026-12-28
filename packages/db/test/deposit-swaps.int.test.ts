import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DatabaseHandle } from '../src/client.ts';
import { withTenant } from '../src/context.ts';
import { depositSwaps } from '../src/schema/index.ts';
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
