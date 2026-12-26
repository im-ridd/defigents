import { operatorSwapComparisonResponse, type CreateInviteResponse } from '@defigents/api-contract';
import { DEPOSIT_SWAP_COINS } from '@defigents/core';
import { recordSwapQuotes, type SwapQuoteSample } from '@defigents/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { acceptInvite, errorCode, setupAccount, startApp, type Account, type TestApp } from './support/harness.ts';

const PATH = '/api/operator/swap-comparison';
const { sol, usdcSolana } = DEPOSIT_SWAP_COINS;

/** 10 SOL at 100 dollars, for 995.80 USDC. */
const QUOTE: SwapQuoteSample = {
  provider: 'near-intents',
  sell: sol.asset,
  buy: usdcSolana.asset,
  usd: 1000,
  askedAt: new Date('2026-12-26T19:20:07Z'),
  sellAmount: 10_000_000_000n,
  sellPrice: '100',
  buyPrice: '1',
  appFeeBps: 40,
  expectedBuy: 995_800_000n,
  minBuy: 990_000_000n,
  seconds: 30,
  missing: null,
  detail: null,
};

let t: TestApp;
let alice: Account;

beforeAll(async () => {
  t = await startApp();
  alice = await setupAccount(t.app, 'Alice swaps');
});

afterAll(async () => {
  await t.close();
});

describe('the comparison of the swap ways in the Lab (ADR 0056)', () => {
  it('shows the operator what the user pays and what we keep', async () => {
    await recordSwapQuotes(t.database.db, new Date('2026-12-26T19:00:00Z'), [
      QUOTE,
      { ...QUOTE, provider: 'direct', expectedBuy: 995_700_000n },
    ]);
    const response = await alice.client.get(PATH);
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    const { last, swaps } = operatorSwapComparisonResponse.parse(response.body);
    expect(last).toBe('2026-12-26T19:00:00.000Z');
    expect(swaps).toEqual([
      {
        sell: { symbol: 'SOL', network: 'Solana' },
        buy: { symbol: 'USDC', network: 'Solana' },
        usd: 1000,
        ways: [
          { provider: 'near-intents', kind: 'service', typicalCost: '0.42', latestCost: '0.42', kept: '0.2' },
          { provider: 'direct', kind: 'direct', typicalCost: '0.43', latestCost: '0.43', kept: '0.4' },
        ],
        missing: [],
      },
    ]);
  });

  it('is not there for anybody else', async () => {
    const invite = (await alice.client.post('/api/invites', {})).body as CreateInviteResponse;
    const bob = (await acceptInvite(t.app, invite.url, 'Bob swaps')).client;
    expect(errorCode(await bob.get(PATH))).toBe('NOT_FOUND');
  });
});
