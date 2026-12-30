import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DatabaseHandle } from '../src/client.ts';
import { withTenant, withUser } from '../src/context.ts';
import {
  depositSwapProgress,
  depositSwaps,
  swapReferralEarnings,
  swapReferralPayments,
  swapReferrals,
  swapReferralShares,
  swapReferrers,
} from '../src/schema/index.ts';
import {
  acceptSwapReferral,
  bookSwapReferral,
  chooseSwapReferralShare,
  ownSwapReferrals,
  recordSwapReferralPayment,
  saveSwapReferrer,
  swapReferralBook,
  swapReferralBookSwaps,
  swapReferralsDue,
  swapReferralShare,
} from '../src/swap-referrals.ts';
import { appDatabase, createWorkspace, expectDbRefusal, ownerClient, type Workspace } from './helpers.ts';

const ADDRESS = '0x52908400098527886E0F7030069857D2E4169EE7';
const DAY = 86_400_000;

let app: DatabaseHandle;
let owner: pg.Client;
let operator: Workspace;
/** Invites; Bob came through their link, and Carol did not. */
let alice: Workspace;
let bob: Workspace;
let carol: Workspace;

beforeAll(async () => {
  app = appDatabase();
  owner = await ownerClient();
  [operator, alice, bob, carol] = [
    await createWorkspace(app.db, 'Operator referrals'),
    await createWorkspace(app.db, 'Alice referrals'),
    await createWorkspace(app.db, 'Bob referrals'),
    await createWorkspace(app.db, 'Carol referrals'),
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

const enable = (ws: Workspace, code: string, payoutAddress = ADDRESS): Promise<boolean> =>
  withUser(app.db, ws.userId, (tx) => saveSwapReferrer(tx, { userId: ws.userId, code, payoutAddress }));
const accept = (ws: Workspace, code: string) => withUser(app.db, ws.userId, (tx) => acceptSwapReferral(tx, code));
const own = (ws: Workspace) => withUser(app.db, ws.userId, ownSwapReferrals);
const book = async (ws: Workspace) =>
  (await withUser(app.db, ws.userId, swapReferralBook)).find((line) => line.referrerId === alice.userId);

async function swap(ws: Workspace, stage: string, createdAt = new Date()): Promise<string> {
  return withTenant(app.db, ws, async (tx) => {
    const [row] = await tx
      .insert(depositSwaps)
      .values({
        tenantId: ws.tenantId,
        createdBy: ws.userId,
        createdAt,
        provider: 'relay',
        sellAsset: 'BTC',
        buyAsset: 'ETH',
        sellAmount: '2000000',
        expectedBuy: '600',
        minBuy: '500',
        recipient: 'to',
        refundTo: 'back',
        depositAddress: 'deposit',
        depositBefore: createdAt,
        reference: 'ref',
        proof: '{}',
      })
      .returning({ id: depositSwaps.id });
    if (!row) throw new Error('not saved');
    await tx.insert(depositSwapProgress).values({ swapId: row.id, tenantId: ws.tenantId, stage });
    return row.id;
  });
}
const due = async (): Promise<string[]> => (await swapReferralsDue(app.db, 100)).map(({ swapId }) => swapId);

describe('the link of who invites', () => {
  it('belongs to one person, who may only change where they are paid', async () => {
    expect(await enable(alice, 'alice222')).toBe(true);
    expect(await enable(carol, 'alice222')).toBe(false);
    expect(await enable(alice, 'another2', '5Q544fKrFoe6tsEbD7S8EmxGTJYAKtTVhAW5Q5pge4j1')).toBe(true);
    expect((await own(alice)).referrer).toEqual({
      code: 'alice222',
      payoutAddress: '5Q544fKrFoe6tsEbD7S8EmxGTJYAKtTVhAW5Q5pge4j1',
    });
    expect((await own(carol)).referrer).toBeNull();
    await expectDbRefusal(
      withUser(app.db, alice.userId, (tx) => tx.update(swapReferrers).set({ code: 'changed2' })),
      /permission denied/,
    );
    const forBob = { userId: bob.userId, code: 'forbobbb', payoutAddress: ADDRESS };
    await expectDbRefusal(
      withUser(app.db, carol.userId, (tx) => tx.insert(swapReferrers).values(forBob)),
      /row-level security/,
    );
  });

  it('counts once, before the first swap, and never for oneself', async () => {
    expect(await accept(alice, 'alice222')).toBe('own');
    expect(await accept(bob, 'nobody22')).toBe('unknown');
    expect(await accept(bob, 'alice222')).toBe('accepted');
    expect(await accept(bob, 'alice222')).toBe('already');
    expect([(await own(bob)).invited, (await own(alice)).invited]).toEqual([true, false]);
    await swap(carol, 'expired');
    expect(await accept(carol, 'alice222')).toBe('swapped');
    await expectDbRefusal(
      withUser(app.db, alice.userId, (tx) =>
        tx.insert(swapReferrals).values({ userId: alice.userId, referrerId: bob.userId }),
      ),
      /permission denied/,
    );
    await expectDbRefusal(
      withUser(app.db, bob.userId, (tx) => tx.select({ who: swapReferrals.referrerId }).from(swapReferrals)),
      /permission denied/,
    );
  });
});

describe('the book', () => {
  it('has the delivered swaps of twelve months, once each, with the share of that moment', async () => {
    const start = new Date(Date.now() - 400 * DAY);
    const first = await swap(bob, 'delivered', start);
    const [refunded, last, late] = [
      await swap(bob, 'refunded', start),
      await swap(bob, 'delivered', new Date(start.getTime() + 364 * DAY)),
      await swap(bob, 'delivered', new Date(start.getTime() + 367 * DAY)),
    ];
    const others = await swap(carol, 'delivered');
    expect(await due()).toEqual([first, last, late]);
    expect(await swapReferralShare(app.db)).toBe(2500);
    expect(await bookSwapReferral(app.db, first, '10')).toBe(true);
    expect(await bookSwapReferral(app.db, first, '10')).toBe(false);
    expect(await due()).toEqual([last]);
    for (const outside of [refunded, late, others, randomUUID()]) {
      expect(await bookSwapReferral(app.db, outside, '10')).toBe(false);
    }
    const choose = (ws: Workspace) => withUser(app.db, ws.userId, (tx) => chooseSwapReferralShare(tx, 1000));
    expect(await choose(alice)).toBe(false);
    expect(await choose(operator)).toBe(true);
    expect(await bookSwapReferral(app.db, last, '0.012345')).toBe(true);
    // 25% of 10 dollars, and 10% of a cent and a bit: never rounded up.
    expect(await own(alice)).toMatchObject({ swaps: 2, owedUsd: '2.501234' });
    expect(await own(bob)).toMatchObject({ swaps: 0, owedUsd: '0' });
    await expectDbRefusal(app.db.insert(swapReferralShares).values({ shareBps: 5 }), /permission denied/);
    const loss = await swap(bob, 'delivered', new Date(Date.now() - 300 * DAY));
    await expectDbRefusal(bookSwapReferral(app.db, loss, '-1'), /check constraint/);
  });

  it('never tells who invites which swap it was, nor what stayed with us', async () => {
    const { swapId, keptUsd } = swapReferralEarnings;
    for (const column of [{ swapId }, { keptUsd }]) {
      await expectDbRefusal(
        withUser(app.db, alice.userId, (tx) => tx.select(column).from(swapReferralEarnings)),
        /permission denied/,
      );
    }
  });

  it('is read whole by the operator only, who writes what was paid and never more', async () => {
    expect(await book(alice)).toBeUndefined();
    expect(await withUser(app.db, alice.userId, (tx) => swapReferralBookSwaps(tx, alice.userId))).toEqual([]);
    expect(await book(operator)).toMatchObject({
      name: 'Alice referrals owner',
      code: 'alice222',
      people: 1,
      swaps: 2,
      owedUsd: '2.501234',
      paidUsd: '0',
      lastPaidAt: null,
    });
    const swaps = await withUser(app.db, operator.userId, (tx) => swapReferralBookSwaps(tx, alice.userId));
    expect(swaps).toMatchObject([
      { keptUsd: '0.012345', shareBps: 1000, owedUsd: '0.001234' },
      { keptUsd: '10.000000', shareBps: 2500, owedUsd: '2.500000' },
    ]);
    const pay = (ws: Workspace, usd: string, transaction = 'a'.repeat(64)) =>
      withUser(app.db, ws.userId, (tx) =>
        recordSwapReferralPayment(tx, { referrerId: alice.userId, usd, address: ADDRESS, transaction }),
      );
    expect(await pay(alice, '1')).toBe('unknown');
    expect(await pay(operator, '2.501235')).toBe('over');
    expect(await pay(operator, '2')).toBe('recorded');
    expect(await pay(operator, '0.1')).toBe('already');
    expect(await pay(operator, '0.6', 'b'.repeat(64))).toBe('over');
    expect(await book(operator)).toMatchObject({ paidUsd: '2.000000', lastPaidAt: expect.any(Date) as Date });
    expect((await own(alice)).payments).toMatchObject([{ usd: '2.000000', address: ADDRESS }]);
    expect((await own(bob)).payments).toEqual([]);
    const more = { referrerId: alice.userId, usd: '1', address: ADDRESS, transaction: 'c'.repeat(64) };
    await expectDbRefusal(
      withUser(app.db, alice.userId, (tx) => tx.insert(swapReferralPayments).values(more)),
      /permission denied/,
    );
  });

  it('keeps two payments made together within what is owed', async () => {
    const pay = (transaction: string) =>
      withUser(app.db, operator.userId, (tx) =>
        recordSwapReferralPayment(tx, { referrerId: alice.userId, usd: '0.4', address: ADDRESS, transaction }),
      );
    const outcomes = await Promise.all([pay('d'.repeat(64)), pay('e'.repeat(64))]);
    expect(outcomes.toSorted((a, b) => a.localeCompare(b))).toEqual(['over', 'recorded']);
  });
});
