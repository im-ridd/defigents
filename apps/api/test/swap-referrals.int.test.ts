import {
  ownSwapReferralsResponse,
  swapReferralBookResponse,
  swapReferralSwapsResponse,
  type CreateInviteResponse,
} from '@defigents/api-contract';
import { DEPOSIT_SWAP_COINS } from '@defigents/core';
import { bookSwapReferral, schema, withTenant } from '@defigents/db';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  acceptInvite,
  errorCode,
  loginWithPasskey,
  setupAccount,
  startApp,
  type Account,
  type TestApp,
} from './support/harness.ts';

const MINE = '/api/swap-referrals';
const BOOK = `${MINE}/book`;
const SHARE = `${MINE}/share`;
const EVM = '0x52908400098527886E0F7030069857D2E4169EE7';
const TRANSACTION = 'ab'.repeat(32);
const { sol, usdcSolana } = DEPOSIT_SWAP_COINS;

let t: TestApp;
let alice: Account;
let bob: Pick<Account, 'client' | 'me'>;

beforeAll(async () => {
  t = await startApp({});
  alice = await setupAccount(t.app, 'Alice referrals');
  const invite = (await alice.client.post('/api/invites', {})).body as CreateInviteResponse;
  const { client } = await acceptInvite(t.app, invite.url, 'Bob referrals');
  bob = { client, me: await client.me() };
});

afterAll(async () => {
  await t.close();
});

const own = async () => ownSwapReferralsResponse.parse((await alice.client.get(MINE)).body);
const book = async () => swapReferralBookResponse.parse((await alice.client.get(BOOK)).body);

/** A swap of Bob's that was delivered, with these dollars kept by us. */
async function bobSwaps(keptUsd: string): Promise<string> {
  const ctx = { tenantId: bob.me.tenants[0]?.id ?? '', userId: bob.me.user.id };
  const id = await withTenant(t.database.db, ctx, async (tx) => {
    const [swap] = await tx
      .insert(schema.depositSwaps)
      .values({
        tenantId: ctx.tenantId,
        createdBy: ctx.userId,
        provider: 'jupiter',
        sellAsset: sol.asset,
        buyAsset: usdcSolana.asset,
        sellAmount: '1',
        expectedBuy: '1',
        minBuy: '1',
        recipient: 'to',
        refundTo: 'back',
        depositAddress: 'deposit',
        depositBefore: new Date(),
        reference: 'ref',
        proof: '{}',
        referralCode: (await own()).link?.code ?? null,
      })
      .returning({ id: schema.depositSwaps.id });
    if (!swap) throw new Error('not saved');
    await tx
      .insert(schema.depositSwapProgress)
      .values({ swapId: swap.id, tenantId: ctx.tenantId, stage: 'delivered', nextLookAt: null });
    return swap.id;
  });
  expect(await bookSwapReferral(t.database.db, id, keptUsd)).toBe(true);
  return id;
}

const audited = async (action: string) =>
  withTenant(t.database.db, { tenantId: alice.me.tenants[0]?.id ?? '' }, (tx) =>
    tx.select().from(schema.auditLog).where(eq(schema.auditLog.action, action)),
  );

describe('who brings people to Swap', () => {
  it('has no link until they say where to be paid, with a passkey', async () => {
    expect(await own()).toEqual({
      link: null,
      swaps: 0,
      owedUsd: '0',
      paidUsd: '0',
      dueUsd: '0',
      payments: [],
    });
    const later = await loginWithPasskey(t.app, alice.authenticator);
    expect(errorCode(await later.put(MINE, { payoutAddress: EVM }))).toBe('REAUTH_REQUIRED');
    const usdc = usdcSolana.asset.split(':').at(-1) ?? '';
    for (const payoutAddress of ['somewhere', EVM.replace('E', 'e'), usdc]) {
      expect(errorCode(await alice.client.put(MINE, { payoutAddress }))).toBe('INVALID_WALLET');
    }
    expect((await own()).link).toBeNull();
  });

  it('keeps the same link when the address changes', async () => {
    const first = ownSwapReferralsResponse.parse((await alice.client.put(MINE, { payoutAddress: EVM })).body).link;
    expect(first?.payoutAddress).toBe(EVM);
    const solana = '7dHbWXmci3dT8UFYWYZweBLXgycu7Y3iL6trKn1Y7ARj';
    await alice.client.put(MINE, { payoutAddress: solana });
    expect((await own()).link).toEqual({ code: first?.code, payoutAddress: solana, status: 'waiting' });
    expect(await audited('swap_referral.address')).toHaveLength(2);
  });

  it('counts only once the operator approves it, with a passkey', async () => {
    // The other test files share this database and add people of their own.
    const code = (await own()).link?.code;
    const asking = (await book()).people.find((person) => person.code === code);
    expect(asking).toMatchObject({ status: 'waiting', swaps: 0 });
    const approval = `${BOOK}/${asking?.id ?? ''}/approval`;
    const later = await loginWithPasskey(t.app, alice.authenticator);
    expect(errorCode(await later.put(approval, { approved: true }))).toBe('REAUTH_REQUIRED');
    // Turning it down takes risk away.
    expect((await later.put(approval, { approved: false })).status).toBe(200);
    expect((await own()).link?.status).toBe('refused');
    const answer = await alice.client.put(approval, { approved: true });
    const { people } = swapReferralBookResponse.parse(answer.body);
    expect(people.find((person) => person.code === code)).toMatchObject({ status: 'approved' });
    expect((await own()).link?.status).toBe('approved');
    expect(await audited('swap_referral.approved')).toMatchObject([{ target: asking?.id }]);
    expect(await audited('swap_referral.refused')).toHaveLength(1);
    const nobody = `${BOOK}/00000000-0000-4000-8000-000000000000/approval`;
    expect((await alice.client.put(nobody, { approved: true })).status).toBe(404);
  });

  it('sees what they are owed, and the operator writes down what was paid', async () => {
    const code = (await own()).link?.code ?? '';
    const swapId = await bobSwaps('10');
    expect(await own()).toMatchObject({ swaps: 1, owedUsd: '2.5', paidUsd: '0', dueUsd: '2.5' });
    const first = (await book()).people.find((person) => person.code === code);
    expect(first).toMatchObject({ code, status: 'approved', swaps: 1, dueUsd: '2.5', lastPaidAt: null });
    const line = `${BOOK}/${first?.id ?? ''}`;
    const { swaps } = swapReferralSwapsResponse.parse((await alice.client.get(`${line}/swaps`)).body);
    expect(swaps).toMatchObject([{ id: swapId, keptUsd: '10', shareBps: 2500, owedUsd: '2.5' }]);

    const payment = { usd: '2', address: EVM, transaction: TRANSACTION };
    const pay = async (change: object) => alice.client.post(`${line}/payments`, { ...payment, ...change });
    const later = await loginWithPasskey(t.app, alice.authenticator);
    expect(errorCode(await later.post(`${line}/payments`, payment))).toBe('REAUTH_REQUIRED');
    expect(errorCode(await pay({ usd: '2.500001' }))).toBe('REFERRAL_PAYMENT_REFUSED');
    for (const usd of ['0', '-1', '1.0000001', '1e2']) expect((await pay({ usd })).status).toBe(400);
    expect((await pay({ transaction: 'https://example.org/tx/1' })).status).toBe(400);

    const { people } = swapReferralBookResponse.parse((await pay({})).body);
    expect(people.find((person) => person.code === code)).toMatchObject({ paidUsd: '2', dueUsd: '0.5' });
    expect(errorCode(await pay({ usd: '0.1' }))).toBe('REFERRAL_PAYMENT_REFUSED');
    expect(await own()).toMatchObject({ dueUsd: '0.5', payments: [{ usd: '2', address: EVM }] });
    expect(await audited('swap_referral.paid')).toMatchObject([{ target: first?.id, data: payment }]);
    expect((await alice.client.post(`${BOOK}/${swapId}/payments`, payment)).status).toBe(404);
  });

  it('gets another share from the next swaps on, chosen by the operator with a passkey', async () => {
    const later = await loginWithPasskey(t.app, alice.authenticator);
    expect(errorCode(await later.put(SHARE, { shareBps: 1000 }))).toBe('REAUTH_REQUIRED');
    for (const shareBps of [-1, 10_001, 0.5]) expect((await alice.client.put(SHARE, { shareBps })).status).toBe(400);
    expect((await alice.client.put(SHARE, { shareBps: 1000 })).body).toMatchObject({ shareBps: 1000 });
    await bobSwaps('10');
    expect(await own()).toMatchObject({ swaps: 2, owedUsd: '3.5' });
    expect(await audited('swap_referral.share_chosen')).toMatchObject([{ data: { shareBps: 1000 } }]);
  });

  it('gives a link to every account, and the book to the operator alone', async () => {
    const id = alice.me.user.id;
    const answers = await Promise.all([
      bob.client.put(`${BOOK}/${id}/approval`, { approved: true }),
      bob.client.get(BOOK),
      bob.client.get(`${BOOK}/${id}/swaps`),
      bob.client.put(SHARE, { shareBps: 0 }),
      bob.client.post(`${BOOK}/${id}/payments`, { usd: '1', address: EVM, transaction: TRANSACTION }),
    ]);
    expect(answers.map(errorCode)).toEqual(answers.map(() => 'NOT_FOUND'));
    expect(ownSwapReferralsResponse.parse((await bob.client.get(MINE)).body)).toMatchObject({ link: null, swaps: 0 });
    const saved = ownSwapReferralsResponse.parse((await bob.client.put(MINE, { payoutAddress: EVM })).body);
    expect(saved.link).toMatchObject({ payoutAddress: EVM, status: 'waiting' });
  });
});
