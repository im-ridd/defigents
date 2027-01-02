import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DatabaseHandle } from '../src/client.ts';
import { withTenant, withUser } from '../src/context.ts';
import {
  chooseSwapFee,
  chooseSwapFeeAccount,
  chooseSwapProvider,
  claimOwnSwaps,
  depositSwapsDue,
  swapFeeWallets,
  swapKeepBps,
  swapKeptTotals,
  swapProvidersOff,
} from '../src/deposit-swaps.ts';
import {
  depositSwapProgress,
  depositSwapRuns,
  depositSwaps,
  depositSwapTransactions,
  swapFeeAccounts,
  swapFeeChoices,
  swapProviderChoices,
} from '../src/schema/index.ts';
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

/** All watched from the start: one refused before its turn would count as an error that nobody handles. */
const allRefused = async (attempts: readonly Promise<unknown>[]): Promise<void> => {
  await Promise.all(attempts.map((attempt) => expectDbRefusal(attempt, /permission denied/)));
};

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

  it('refuse a fee above the most we may ask, amounts that do not hold together and the same coin twice', async () => {
    const wrong = [
      { appFeeBps: 1001 },
      { appFeeBps: -1 },
      { minBuy: '0' },
      { minBuy: '700000000000000000' },
      { buyAsset: 'BTC' },
    ];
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
    await allRefused([
      withTenant(app.db, alice, (tx) => tx.update(depositSwapProgress).set({ swapId: alice.tenantId })),
      withTenant(app.db, alice, (tx) => tx.delete(depositSwapProgress)),
    ]);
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

  it('has nowhere to go until the operator chooses a wallet, and nobody else can', async () => {
    const wallet = `0x${'ab'.repeat(20)}`;
    expect(await withUser(app.db, bob.userId, (tx) => chooseSwapFeeAccount(tx, wallet))).toBe(false);
    await expectDbRefusal(app.db.insert(swapFeeAccounts).values({ address: wallet }), /permission denied/);
    expect(await swapFeeWallets(app.db)).toEqual({ evm: undefined, solana: undefined, thorchain: undefined });
  });

  it('tells what came back to nobody but the operator', async () => {
    expect(await withUser(app.db, bob.userId, swapKeptTotals)).toEqual([]);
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

describe('a swap through an address of ours (ADR 0063)', () => {
  const LONG_AGO = new Date('2026-12-01T12:00:00Z');
  const open = (ws: Workspace, nextStepAt: Date | null): Promise<string> =>
    withTenant(app.db, ws, async (tx) => {
      const [swap] = await tx.insert(depositSwaps).values(swapOf(ws)).returning({ id: depositSwaps.id });
      if (!swap) throw new Error('not saved');
      const until = new Date('2027-01-28T13:00:00Z');
      await tx
        .insert(depositSwapRuns)
        .values({ swapId: swap.id, tenantId: ws.tenantId, expiresAt: LONG_AGO, watchUntil: until, nextStepAt });
      return swap.id;
    });
  const transaction = (ws: Workspace, swapId: string) => ({
    tenantId: ws.tenantId,
    swapId,
    purpose: 'swap',
    amount: '1',
    fee: '0',
    hash: '0x1',
    signed: '0x2',
    sentAt: LONG_AGO,
  });

  it('is given to one engine at a time, and comes back if nobody moves it on', async () => {
    const [due, later, over] = [
      await open(alice, LONG_AGO),
      await open(bob, new Date(Date.now() + 3_600_000)),
      await open(bob, null),
    ];
    const [one, other] = await Promise.all([claimOwnSwaps(app.db, 100, 60), claimOwnSwaps(app.db, 100, 60)]);
    const claimed = [...one, ...other].map((ref) => ref.swapId);
    expect(claimed.filter((id) => id === due)).toHaveLength(1);
    expect(claimed).not.toContain(later);
    expect(claimed).not.toContain(over);
    const [run] = await withTenant(app.db, alice, (tx) =>
      tx.select().from(depositSwapRuns).where(eq(depositSwapRuns.swapId, due)),
    );
    expect(run?.nextStepAt?.getTime()).toBeGreaterThan(Date.now() + 30_000);
  });

  it('belongs to its workspace, and the app can move it on but not change its terms', async () => {
    const swapId = await open(alice, null);
    expect(
      await withTenant(app.db, bob, (tx) =>
        tx.select().from(depositSwapRuns).where(eq(depositSwapRuns.swapId, swapId)),
      ),
    ).toEqual([]);
    await withTenant(app.db, alice, (tx) =>
      tx.update(depositSwapRuns).set({ missedAt: LONG_AGO, ignored: '5' }).where(eq(depositSwapRuns.swapId, swapId)),
    );
    await allRefused([
      withTenant(app.db, alice, (tx) => tx.update(depositSwapRuns).set({ expiresAt: new Date() })),
      withTenant(app.db, alice, (tx) => tx.update(depositSwapRuns).set({ keptTo: 'thief' })),
      withTenant(app.db, alice, (tx) => tx.delete(depositSwapRuns)),
    ]);
  });

  it('keeps the gas we put forward and our fee, for an address of ours', async () => {
    const keep = (terms: { gasKept?: string; feeKept?: string; keptTo?: string }) =>
      withTenant(app.db, alice, async (tx) => {
        const [swap] = await tx.insert(depositSwaps).values(swapOf(alice)).returning({ id: depositSwaps.id });
        const times = { expiresAt: LONG_AGO, watchUntil: LONG_AGO, nextStepAt: null };
        await tx
          .insert(depositSwapRuns)
          .values({ swapId: swap?.id ?? '', tenantId: alice.tenantId, ...times, ...terms });
      });
    await keep({ gasKept: '5', keptTo: 'us' });
    await keep({ gasKept: '5', feeKept: '1', keptTo: 'us' });
    for (const wrong of [{ gasKept: '5' }, { keptTo: 'us' }, { gasKept: '5', feeKept: '-1', keptTo: 'us' }]) {
      await expectDbRefusal(keep(wrong), /check constraint/);
    }
  });

  it('has one transaction on its way at a time, whose bytes never change', async () => {
    const swapId = await open(alice, null);
    const send = () =>
      withTenant(app.db, alice, (tx) => tx.insert(depositSwapTransactions).values(transaction(alice, swapId)));
    await send();
    await expectDbRefusal(send(), /duplicate key/);
    await expectDbRefusal(
      withTenant(app.db, bob, (tx) => tx.insert(depositSwapTransactions).values(transaction(bob, swapId))),
      /duplicate key|foreign key/,
    );
    const of = eq(depositSwapTransactions.swapId, swapId);
    // Over, without saying when.
    await expectDbRefusal(
      withTenant(app.db, alice, (tx) => tx.update(depositSwapTransactions).set({ status: 'failed' }).where(of)),
      /check constraint/,
    );
    await withTenant(app.db, alice, (tx) =>
      tx
        .update(depositSwapTransactions)
        .set({ status: 'failed', endedAt: sql`now()` })
        .where(of),
    );
    await send();
    await allRefused([
      withTenant(app.db, alice, (tx) => tx.update(depositSwapTransactions).set({ signed: 'other' })),
      withTenant(app.db, alice, (tx) => tx.delete(depositSwapTransactions)),
    ]);
  });
});
