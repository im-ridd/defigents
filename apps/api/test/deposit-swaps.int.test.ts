import { depositSwapCoinsResponse, depositSwapQuoteResponse, type CreateInviteResponse } from '@defigents/api-contract';
import { DEPOSIT_SWAP_COINS } from '@defigents/core';
import type { QuoteDepositSwapData, QuoteDepositSwapResult } from '@defigents/jobs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DepositSwapAsker } from '../src/deposit-swaps/deposit-swap-quoter.ts';
import { SwapsUnavailableError } from '../src/errors.ts';
import { acceptInvite, errorCode, setupAccount, startApp, type Account, type TestApp } from './support/harness.ts';

const COINS = '/api/deposit-swaps/coins';
const QUOTE = '/api/deposit-swaps/quote';
const ADDRESS = '/api/deposit-swaps/address';
const { sol, usdcSolana, xmr } = DEPOSIT_SWAP_COINS;
/** 10 SOL. */
const BODY = { sell: sol.asset, buy: usdcSolana.asset, amount: '10000000000', withFee: false };

/** SOL at 100 dollars: 995.80 USDC for 1,000 dollars. */
const ANSWER: QuoteDepositSwapResult = {
  quotes: [{ provider: 'near-intents', expectedBuy: '995800000', minBuy: '985800000', seconds: 30 }],
  missing: [{ provider: 'relay', reason: 'too-small' }],
  sellPrice: '100',
  buyPrice: '1',
};

class FakeAsker implements DepositSwapAsker {
  readonly asked: QuoteDepositSwapData[] = [];
  answer: QuoteDepositSwapResult | undefined = ANSWER;

  quote(data: QuoteDepositSwapData): Promise<QuoteDepositSwapResult> {
    this.asked.push(data);
    return this.answer ? Promise.resolve(this.answer) : Promise.reject(new SwapsUnavailableError());
  }
}

const asker = new FakeAsker();
let t: TestApp;
let alice: Account;

beforeAll(async () => {
  t = await startApp({}, { depositSwapAsker: asker });
  alice = await setupAccount(t.app, 'Alice deposit swaps');
});

afterAll(async () => {
  await t.close();
});

describe('the Swap page (ADR 0056)', () => {
  it('offers the coins with their networks, Monero aside', async () => {
    const { coins } = depositSwapCoinsResponse.parse((await alice.client.get(COINS)).body);
    expect(coins).toHaveLength(9);
    expect(coins.map((c) => c.symbol)).not.toContain('XMR');
    expect(coins[0]).toMatchObject({ symbol: 'BTC', network: 'Bitcoin', decimals: 8 });
  });

  it('shows what arrives, what it costs and what we would keep', async () => {
    asker.answer = ANSWER;
    const plain = depositSwapQuoteResponse.parse((await alice.client.post(QUOTE, BODY)).body);
    expect(plain).toEqual({
      routes: [
        {
          provider: 'near-intents',
          expectedBuy: '995800000',
          minBuy: '985800000',
          seconds: 30,
          cost: '0.42',
          kept: '0',
        },
      ],
      missing: [{ provider: 'relay', reason: 'too-small' }],
      sellPriceUsd: '100',
      buyPriceUsd: '1',
    });
    const withFee = depositSwapQuoteResponse.parse((await alice.client.post(QUOTE, { ...BODY, withFee: true })).body);
    // NEAR Intents keeps half of it.
    expect(withFee.routes[0]?.kept).toBe('0.2');
    expect(asker.asked.map((a) => a.appFeeBps)).toEqual([0, 40]);
  });

  it('still quotes without market prices, and says when nobody answers', async () => {
    asker.answer = { ...ANSWER, sellPrice: null };
    const quote = depositSwapQuoteResponse.parse((await alice.client.post(QUOTE, BODY)).body);
    expect(quote.routes[0]?.cost).toBeNull();
    asker.answer = undefined;
    expect(errorCode(await alice.client.post(QUOTE, BODY))).toBe('SWAPS_UNAVAILABLE');
  });

  it('refuses a coin it does not offer, the same coin twice and no amount', async () => {
    expect(errorCode(await alice.client.post(QUOTE, { ...BODY, buy: xmr.asset }))).toBe('SWAP_REFUSED');
    expect((await alice.client.post(QUOTE, { ...BODY, buy: sol.asset })).status).toBe(400);
    expect((await alice.client.post(QUOTE, { ...BODY, amount: '0' })).status).toBe(400);
  });

  it('checks an address against the network of its coin', async () => {
    const check = async (address: string): Promise<unknown> =>
      (await alice.client.post(ADDRESS, { asset: sol.asset, address })).body;
    expect(await check('5Q544fKrFoe6tsEbD7S8EmxGTJYAKtTVhAW5Q5pge4j1')).toEqual({ valid: true });
    expect(await check('0x52908400098527886E0F7030069857D2E4169EE7')).toEqual({ valid: false });
  });

  it('is not there for anybody else', async () => {
    const invite = (await alice.client.post('/api/invites', {})).body as CreateInviteResponse;
    const bob = (await acceptInvite(t.app, invite.url, 'Bob deposit swaps')).client;
    const address = { asset: sol.asset, address: '5Q544fKrFoe6tsEbD7S8EmxGTJYAKtTVhAW5Q5pge4j1' };
    expect(errorCode(await bob.get(COINS))).toBe('NOT_FOUND');
    expect(errorCode(await bob.post(QUOTE, BODY))).toBe('NOT_FOUND');
    expect(errorCode(await bob.post(ADDRESS, address))).toBe('NOT_FOUND');
  });
});
