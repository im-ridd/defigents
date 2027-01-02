import { randomUUID } from 'node:crypto';
import {
  depositSwapCoinsResponse,
  depositSwapCoinView,
  depositSwapQuoteResponse,
  depositSwapsResponse,
  depositSwapView,
  ownSwapCostsResponse,
  ownSwapPhraseResponse,
  ownSwapsResponse,
  swapFeeResponse,
  swapProvidersResponse,
  swapTokenSearchResponse,
  type CreateInviteResponse,
} from '@defigents/api-contract';
import { DEPOSIT_SWAP_COINS, type AssetId, type SwapCoin } from '@defigents/core';
import { decideSwapReferrer, saveSwapCoins, saveSwapReferrer, schema, withTenant, withUser } from '@defigents/db';
import type {
  AgreeOwnSwapResult,
  FindSwapTokensResult,
  KeepSwapTokenResult,
  OpenDepositSwapData,
  OpenDepositSwapResult,
  QuoteDepositSwapData,
  QuoteDepositSwapResult,
  SwapFeesHeldResult,
} from '@defigents/jobs';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { MAX_UNUSED_SWAPS } from '../src/deposit-swaps/deposit-swap-service.ts';
import type { DepositSwapAsker } from '../src/deposit-swaps/deposit-swap-quoter.ts';
import type { DepositSwapSigner, OwnDepositsStatus, SwapTicketTerms } from '../src/deposit-swaps/own-swap-signer.ts';
import { PlatformLimitError, SwapsUnavailableError } from '../src/errors.ts';
import {
  acceptInvite,
  errorCode,
  loginWithPasskey,
  setupAccount,
  startApp,
  type Account,
  TestClient,
  type TestApp,
} from './support/harness.ts';

const COINS = '/api/deposit-swaps/coins';
const QUOTE = '/api/deposit-swaps/quote';
const ADDRESS = '/api/deposit-swaps/address';
const { sol, usdcEthereum, usdcSolana, xmr } = DEPOSIT_SWAP_COINS;
const EVM = '0x52908400098527886E0F7030069857D2E4169EE7';
const WBTC = 'eip155:42161/erc20:0x2f2a2543b76a4166549f7aab2e75bef0aefc5b0f';
const BASE_ODD = 'eip155:8453/erc20:0xabababababababababababababababababababab';
/** 10 SOL. */
/** A public account: THORChain's own reserve. */
const THORCHAIN_WALLET = 'thor1dheycdevq39qlkxs2a6wuuzyn4aqxhve4qxtxt';
const CHARGED = { sell: sol.asset, buy: usdcSolana.asset, amount: '10000000000' };
const BODY = { ...CHARGED, withFee: false };

/** SOL at 100 dollars: 995.80 USDC for 1,000 dollars. */
const ANSWER: QuoteDepositSwapResult = {
  quotes: [
    {
      provider: 'near-intents',
      expectedBuy: '995800000',
      minBuy: '985800000',
      seconds: 30,
      opens: true,
      accountCost: null,
      comesBack: null,
    },
  ],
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

  tokens: FindSwapTokensResult['tokens'] = [];
  onKeep: (asset: string) => Promise<void> = () => Promise.resolve();

  findTokens(): Promise<FindSwapTokensResult> {
    return Promise.resolve({ provider: 'relay', tokens: this.tokens });
  }

  async keepToken(asset: string): Promise<KeepSwapTokenResult> {
    await this.onKeep(asset);
    return { status: 'kept' };
  }

  readonly opening: OpenDepositSwapData[] = [];
  opened: OpenDepositSwapResult | undefined;

  open(data: OpenDepositSwapData): Promise<OpenDepositSwapResult> {
    this.opening.push(data);
    return this.opened ? Promise.resolve(this.opened) : Promise.reject(new SwapsUnavailableError());
  }

  agreed: AgreeOwnSwapResult = {
    status: 'agreed',
    expectedBuy: '299000000',
    minBuy: '296010000',
    seconds: 60,
    gasKept: '1500000',
    feeKept: '0',
    feeApart: false,
  };

  readonly accounts: string[] = [];

  feesHeld(account: string): Promise<SwapFeesHeldResult> {
    this.accounts.push(account);
    const held = [{ symbol: 'USDC', decimals: 6, units: '250000' }];
    return Promise.resolve({
      services: [
        { id: 'near-intents', held: null },
        { id: 'relay', held },
      ],
    });
  }

  agreeOwn(data: OpenDepositSwapData): Promise<AgreeOwnSwapResult> {
    this.opening.push(data);
    return Promise.resolve(this.agreed);
  }
}

const OUR_ADDRESS = '7dHbWXmci3dT8UFYWYZweBLXgycu7Y3iL6trKn1Y7ARj';

class FakeDepositSigner implements DepositSwapSigner {
  readonly tickets: SwapTicketTerms[] = [];
  refusal: Error | undefined;
  status: OwnDepositsStatus = {
    phrase: 'none',
    paused: false,
    gasWallet: null,
    limits: {
      perSwap: '500',
      perDay: '2000',
      gasPerDay: '20',
      fundPerDay: '50',
      swappedToday: '0',
      gasToday: '0',
      fundedToday: '0',
    },
  };

  depositsStatus(): Promise<OwnDepositsStatus> {
    return Promise.resolve(this.status);
  }

  openTicket(terms: SwapTicketTerms): Promise<string> {
    if (this.refusal) return Promise.reject(this.refusal);
    this.tickets.push(terms);
    return Promise.resolve(OUR_ADDRESS);
  }

  createDepositPhrase(): Promise<{ phrase: string; confirmPositions: number[] }> {
    this.status = { ...this.status, phrase: 'unconfirmed' };
    return Promise.resolve({ phrase: 'one two three', confirmPositions: [1, 2] });
  }

  confirmDepositPhrase(answers: readonly { position: number; word: string }[]): Promise<boolean> {
    const words = ['one', 'two', 'three'];
    const right = answers.every((a) => a.word === words[a.position - 1]);
    if (right) this.status = { ...this.status, phrase: 'confirmed', gasWallet: { evm: EVM, solana: OUR_ADDRESS } };
    return Promise.resolve(right);
  }

  pauseDeposits(): Promise<void> {
    this.status = { ...this.status, paused: true };
    return Promise.resolve();
  }

  resumeDeposits(): Promise<void> {
    this.status = { ...this.status, paused: false };
    return Promise.resolve();
  }
}

const asker = new FakeAsker();
const ownSwapGas = { balance: () => Promise.resolve('7'), token: () => Promise.resolve('40000000') };
const depositSwapSigner = new FakeDepositSigner();
let t: TestApp;
let alice: Account;

beforeAll(async () => {
  t = await startApp({}, { depositSwapAsker: asker, depositSwapSigner, ownSwapGas });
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

  it('offers the coins of the lists too, and keeps the ones taken away only to show old swaps', async () => {
    const doge: SwapCoin = {
      asset: 'eip155:8453/erc20:0x00000000000000000000000000000000000d09e0' as AssetId,
      symbol: 'DOGE',
      decimals: 8,
      network: 'Base',
      logoUrl: 'https://example.org/doge.png',
      names: { 'near-intents': 'doge' },
      offeredBy: ['near-intents'],
      takenBy: ['near-intents'],
      verified: true,
    };
    const seen = async () => {
      const { coins } = depositSwapCoinsResponse.parse((await alice.client.get(COINS)).body);
      return coins.find((c) => c.asset === doge.asset);
    };
    const swap = { ...BODY, buy: doge.asset };
    asker.answer = ANSWER;
    await saveSwapCoins(t.database.db, [doge]);
    expect(await seen()).toMatchObject({
      symbol: 'DOGE',
      logoUrl: 'https://example.org/doge.png',
      deliveredBy: ['near-intents'],
    });
    expect((await alice.client.post(QUOTE, swap)).status).toBe(200);
    await saveSwapCoins(t.database.db, [{ ...doge, offeredBy: [], takenBy: [] }]);
    expect(await seen()).toMatchObject({ symbol: 'DOGE', takenBy: [], deliveredBy: [] });
    expect((await alice.client.post(QUOTE, swap)).status).toBe(422);
    asker.asked.length = 0;
  });

  it('swaps two coins only through a service that takes one and delivers the other', async () => {
    const wbtc: SwapCoin = {
      asset: WBTC as AssetId,
      symbol: 'WBTC',
      decimals: 8,
      network: 'Arbitrum',
      logoUrl: null,
      names: { relay: '42161:0x2f' },
      offeredBy: ['relay'],
      takenBy: [],
      verified: true,
    };
    await saveSwapCoins(t.database.db, [wbtc]);
    const { coins } = depositSwapCoinsResponse.parse((await alice.client.get(COINS)).body);
    expect(coins.find((c) => c.asset === wbtc.asset)).toMatchObject({
      takenBy: [],
      deliveredBy: ['relay'],
      verified: true,
    });
    asker.answer = ANSWER;
    asker.asked.length = 0;
    // Only NEAR Intents takes SOL as long as no list was read, and it does not deliver this one.
    expect(errorCode(await alice.client.post(QUOTE, { ...BODY, buy: wbtc.asset }))).toBe('SWAP_REFUSED');
    const both = ['near-intents', 'relay'];
    await saveSwapCoins(t.database.db, [
      { ...sol, logoUrl: null, names: {}, offeredBy: both, takenBy: both, verified: true },
    ]);
    expect((await alice.client.post(QUOTE, { ...BODY, buy: wbtc.asset })).status).toBe(200);
    expect(errorCode(await alice.client.post(QUOTE, { ...BODY, sell: wbtc.asset }))).toBe('SWAP_REFUSED');
    const [swaps, address] = [`/api/tenants/${alice.me.tenants[0]?.id ?? ''}/deposit-swaps`, EVM];
    const sold = { provider: 'relay', sell: wbtc.asset, buy: BASE_ODD, amount: '1', expectedBuy: '1' };
    const opened = await alice.client.post(swaps, { ...sold, recipient: address, refundTo: address });
    expect(errorCode(opened)).toBe('SWAP_REFUSED');
    expect(asker.opening).toEqual([]);
    asker.asked.length = 0;
  });

  it('finds other tokens, and adds the one picked to its coins', async () => {
    const odd = { asset: BASE_ODD, symbol: 'ODD', decimals: 4, network: 'Base', logoUrl: null, verified: false };
    asker.tokens = [
      { ...odd, fullName: 'Odd one' },
      { ...odd, asset: sol.asset, fullName: 'Known' },
    ];
    const search = async (body: object) => alice.client.post(`${COINS}/search`, body);
    const { tokens } = swapTokenSearchResponse.parse((await search({ text: 'odd', chain: null })).body);
    expect(tokens).toMatchObject([
      { asset: BASE_ODD, chain: 'eip155:8453', fullName: 'Odd one', takenBy: [], deliveredBy: ['relay'] },
    ]);
    expect((await search({ text: ' o ', chain: null })).status).toBe(400);
    // The service no longer has it: nothing is added.
    expect(errorCode(await alice.client.post(COINS, { asset: BASE_ODD }))).toBe('SWAP_REFUSED');
    asker.onKeep = async (asset) => {
      const coin = { ...odd, asset: asset as AssetId, names: { relay: 'odd' }, offeredBy: ['relay'], takenBy: [] };
      await saveSwapCoins(t.database.db, [coin]);
    };
    const kept = depositSwapCoinView.parse((await alice.client.post(COINS, { asset: BASE_ODD })).body);
    expect(kept).toMatchObject({ symbol: 'ODD', takenBy: [], deliveredBy: ['relay'], verified: false });
  });

  it('shows what arrives, what it costs and what we would keep', async () => {
    asker.answer = ANSWER;
    const plain = depositSwapQuoteResponse.parse((await alice.client.post(QUOTE, BODY)).body);
    expect(plain).toEqual({
      routes: [
        {
          provider: 'near-intents',
          signed: false,
          expectedBuy: '995800000',
          minBuy: '985800000',
          seconds: 30,
          cost: '0.42',
          kept: '0',
          opens: true,
          pricedOnArrival: false,
          exactAmount: false,
          accountCost: null,
          comesBack: null,
        },
      ],
      missing: [{ provider: 'relay', reason: 'too-small' }],
      sellPriceUsd: '100',
      buyPriceUsd: '1',
    });
    const withFee = depositSwapQuoteResponse.parse((await alice.client.post(QUOTE, { ...BODY, withFee: true })).body);
    // The same on every route: the worker asks more where the service keeps a part.
    expect(withFee.routes[0]?.kept).toBe('1');
    // What a swap opened now pays: nothing, while the services have nowhere to send it.
    expect((await alice.client.post(QUOTE, CHARGED)).status).toBe(200);
    expect(asker.asked.map((a) => a.keepBps)).toEqual([0, 100, 0]);
  });

  it('does not count as lost what comes back to the user', async () => {
    const [quote] = ANSWER.quotes;
    if (quote === undefined) throw new Error('no quote');
    // 4.20 of the 1,000 dollars sent are not in what arrives: here they come back.
    asker.answer = { ...ANSWER, quotes: [{ ...quote, comesBack: { amount: '42000000', worth: '4200000' } }] };
    const { routes } = depositSwapQuoteResponse.parse((await alice.client.post(QUOTE, BODY)).body);
    asker.answer = ANSWER;
    expect(routes[0]).toMatchObject({ expectedBuy: '995800000', comesBack: '42000000' });
    expect(Number(routes[0]?.cost)).toBe(0);
  });

  it('asks with who receives only when their address is good', async () => {
    asker.asked.length = 0;
    const recipient = '5Q544fKrFoe6tsEbD7S8EmxGTJYAKtTVhAW5Q5pge4j1';
    for (const typed of [recipient, EVM]) await alice.client.post(QUOTE, { ...BODY, recipient: typed });
    expect(asker.asked.map((a) => a.recipient)).toEqual([recipient, undefined]);
  });

  it('lets the operator alone choose what we keep, with a passkey', async () => {
    const FEE = '/api/deposit-swaps/fee';
    const fee = async () => swapFeeResponse.parse((await alice.client.get(FEE)).body);
    expect(await fee()).toEqual({
      keepBps: 100,
      maxBps: 1000,
      account: null,
      solanaAccount: null,
      thorchainAccount: null,
    });
    const later = await loginWithPasskey(t.app, alice.authenticator);
    expect(errorCode(await later.put(FEE, { keepBps: 60 }))).toBe('REAUTH_REQUIRED');
    for (const keepBps of [-1, 1001, 0.5]) expect((await alice.client.put(FEE, { keepBps })).status).toBe(400);

    expect((await alice.client.put(FEE, { keepBps: 60 })).body).toEqual({
      keepBps: 60,
      maxBps: 1000,
      account: null,
      solanaAccount: null,
      thorchainAccount: null,
    });
    asker.asked.length = 0;
    const quoted = depositSwapQuoteResponse.parse((await alice.client.post(QUOTE, { ...BODY, withFee: true })).body);
    expect(quoted.routes[0]?.kept).toBe('0.6');
    expect(asker.asked.map((a) => a.keepBps)).toEqual([60]);
    const ctx = { tenantId: alice.me.tenants[0]?.id ?? '' };
    const audit = await withTenant(t.database.db, ctx, (tx) =>
      tx.select().from(schema.auditLog).where(eq(schema.auditLog.action, 'deposit_swap.fee_chosen')),
    );
    expect(audit).toMatchObject([{ data: { keepBps: 60 } }]);
    // The most the operator may choose, down to the check in the database.
    expect((await alice.client.put(FEE, { keepBps: 1000 })).status).toBe(200);
    await alice.client.put(FEE, { keepBps: 100 });
    expect(await fee()).toMatchObject({ keepBps: 100 });
  });

  it('lets the operator turn a provider off at once, and back on with a passkey', async () => {
    const PROVIDERS = '/api/deposit-swaps/providers';
    const RELAY = `${PROVIDERS}/relay`;
    const list = async () => swapProvidersResponse.parse((await alice.client.get(PROVIDERS)).body).providers;
    const off = async () => (await list()).filter((p) => !p.enabled).map((p) => p.id);
    expect(await list()).toHaveLength(9);
    expect(await list()).toContainEqual({ id: 'relay', signed: false, enabled: true });
    expect(await list()).toContainEqual({ id: 'across', signed: true, enabled: true });

    const later = await loginWithPasskey(t.app, alice.authenticator);
    expect((await later.put(RELAY, { enabled: false })).status).toBe(200);
    expect(await off()).toEqual(['relay']);
    asker.answer = ANSWER;
    asker.asked.length = 0;
    await alice.client.post(QUOTE, BODY);
    expect(asker.asked.map((a) => a.off)).toEqual([['relay']]);

    expect(errorCode(await later.put(RELAY, { enabled: true }))).toBe('REAUTH_REQUIRED');
    expect(await off()).toEqual(['relay']);
    expect((await alice.client.put(RELAY, { enabled: true })).status).toBe(200);
    expect(await off()).toEqual([]);
    expect((await alice.client.put(`${PROVIDERS}/nobody`, { enabled: false })).status).toBe(404);
    const audit = await withTenant(t.database.db, { tenantId: alice.me.tenants[0]?.id ?? '' }, (tx) =>
      tx.select().from(schema.auditLog).where(eq(schema.auditLog.target, 'relay')),
    );
    expect(new Set(audit.map((line) => line.action))).toEqual(
      new Set(['deposit_swap.provider_off', 'deposit_swap.provider_on']),
    );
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

  it('is there for every account, without what the platform chooses', async () => {
    const invite = (await alice.client.post('/api/invites', {})).body as CreateInviteResponse;
    const bob = (await acceptInvite(t.app, invite.url, 'Bob deposit swaps')).client;
    const address = { asset: sol.asset, address: '5Q544fKrFoe6tsEbD7S8EmxGTJYAKtTVhAW5Q5pge4j1' };
    asker.answer = ANSWER;
    expect((await bob.get(COINS)).status).toBe(200);
    expect((await bob.post(QUOTE, BODY)).status).toBe(200);
    expect((await bob.post(`${COINS}/search`, { text: 'odd', chain: null })).status).toBe(200);
    expect((await bob.post(ADDRESS, address)).body).toEqual({ valid: true });
    expect(errorCode(await new TestClient(t.app).post(QUOTE, BODY))).toBe('AUTH_REQUIRED');
    expect(errorCode(await bob.get('/api/deposit-swaps/fee'))).toBe('NOT_FOUND');
    expect(errorCode(await bob.put('/api/deposit-swaps/fee', { keepBps: 0 }))).toBe('NOT_FOUND');
    expect(errorCode(await bob.put('/api/deposit-swaps/fee/account', { address: EVM }))).toBe('NOT_FOUND');
    expect(errorCode(await bob.get('/api/deposit-swaps/fee/held'))).toBe('NOT_FOUND');
  });
});

const DEPOSIT = '7dHbWXmci3dT8UFYWYZweBLXgycu7Y3iL6trKn1Y7ARj';
const opened = (change: object = {}): OpenDepositSwapResult => ({
  status: 'opened',
  depositAddress: DEPOSIT,
  reference: 'ref-1',
  proof: '{"signature":"s"}',
  sellAmount: '10000000000',
  expectedBuy: '995700000',
  minBuy: '985700000',
  seconds: 30,
  depositBefore: new Date(Date.now() + 3_600_000).toISOString(),
  ...change,
});

describe('opening a swap', () => {
  const SOLANA = '5Q544fKrFoe6tsEbD7S8EmxGTJYAKtTVhAW5Q5pge4j1';
  const body = {
    provider: 'near-intents',
    sell: sol.asset,
    buy: usdcSolana.asset,
    amount: '10000000000',
    expectedBuy: '995800000',
    recipient: SOLANA,
    refundTo: SOLANA,
  };
  const swaps = (): string => `/api/tenants/${alice.me.tenants[0]?.id ?? ''}/deposit-swaps`;
  const listed = async () => depositSwapsResponse.parse((await alice.client.get(swaps())).body).swaps;

  beforeEach(() => {
    asker.opening.length = 0;
    asker.opened = opened();
  });

  it('saves the address and shows it until its time, without asking for a passkey', async () => {
    const later = await loginWithPasskey(t.app, alice.authenticator);
    const answer = await later.post(swaps(), body);
    expect(answer.status).toBe(201);
    const swap = depositSwapView.parse(answer.body);
    expect(swap).toMatchObject({ depositAddress: DEPOSIT, expectedBuy: '995700000', refundTo: SOLANA });
    expect(asker.opening).toEqual([{ ...body, keepBps: 0, feeTo: null }]);
    expect(await listed()).toEqual([swap]);
    const ctx = { tenantId: alice.me.tenants[0]?.id ?? '' };
    const audit = await withTenant(t.database.db, ctx, (tx) =>
      tx.select().from(schema.auditLog).where(eq(schema.auditLog.target, swap.id)),
    );
    expect(audit).toMatchObject([
      { action: 'deposit_swap.opened', data: { depositAddress: DEPOSIT, recipient: SOLANA } },
    ]);
  });

  it('waits for the deposit, then shows where it stands and no longer the address', async () => {
    asker.opened = opened({ reference: 'ref-moving' });
    const swap = depositSwapView.parse((await alice.client.post(swaps(), body)).body);
    expect(swap.status).toMatchObject({ stage: 'waiting', over: false, late: false, silent: false, readAt: null });
    const seenAt = new Date(Date.now() - 3 * 3_600_000);
    const ctx = { tenantId: alice.me.tenants[0]?.id ?? '' };
    await withTenant(t.database.db, ctx, (tx) =>
      tx
        .update(schema.depositSwapProgress)
        .set({ stage: 'swapping', received: body.amount, seenAt, readAt: seenAt })
        .where(eq(schema.depositSwapProgress.swapId, swap.id)),
    );
    const moving = (await listed()).find((s) => s.id === swap.id);
    expect(moving).toMatchObject({
      depositAddress: null,
      status: { stage: 'swapping', late: true, silent: true, received: body.amount, delivered: null },
    });
  });

  it('hides an address whose time is over', async () => {
    asker.opened = opened({ depositBefore: new Date(Date.now() - 1000).toISOString(), reference: 'ref-late' });
    await alice.client.post(swaps(), body);
    expect((await listed()).find((s) => s.reference === 'ref-late')?.depositAddress).toBeNull();
  });

  it('saves nothing when an address is wrong, the price moved or the service says no', async () => {
    const before = (await listed()).length;
    const refused = async (change: object = {}): Promise<unknown> =>
      errorCode(await alice.client.post(swaps(), { ...body, ...change }));
    expect(await refused({ recipient: '0x52908400098527886E0F7030069857D2E4169EE7' })).toBe('SWAP_REFUSED');
    expect(await refused({ refundTo: 'nowhere' })).toBe('SWAP_REFUSED');
    expect(asker.opening).toEqual([]);
    asker.opened = { status: 'refused', reason: 'price-moved' };
    expect(await refused()).toBe('SWAP_REFUSED');
    asker.opened = opened({ depositAddress: 'not-an-address' });
    expect(await refused()).toBe('SWAP_REFUSED');
    asker.opened = { status: 'refused', reason: 'too-small' };
    expect(await refused()).toBe('SWAP_REFUSED');
    asker.opened = undefined;
    expect(await refused()).toBe('SWAPS_UNAVAILABLE');
    expect(await listed()).toHaveLength(before);
  });

  it('opens one told by its amount for any account, and saves what is really to be sent', async () => {
    const both = ['near-intents', 'thorchain'];
    const listedBy = { logoUrl: null, names: {}, offeredBy: both, takenBy: both, verified: true };
    await saveSwapCoins(
      t.database.db,
      [sol, usdcSolana].map((coin) => ({ ...coin, ...listedBy })),
    );
    const invite = (await alice.client.post('/api/invites', {})).body as CreateInviteResponse;
    const { client } = await acceptInvite(t.app, invite.url, 'Carol sends an exact amount');
    const hers = `/api/tenants/${(await client.me()).tenants[0]?.id ?? ''}/deposit-swaps`;
    asker.opened = opened({ sellAmount: '9999021660', reference: 'ref-exact' });
    const swap = depositSwapView.parse((await client.post(hers, { ...body, provider: 'thorchain' })).body);
    expect(swap).toMatchObject({ provider: 'thorchain', sellAmount: '9999021660', exactAmount: true });
  });

  it('opens one for any account, in its own workspace alone', async () => {
    const invite = (await alice.client.post('/api/invites', {})).body as CreateInviteResponse;
    const bob = await acceptInvite(t.app, invite.url, 'Bob opens swaps');
    expect(errorCode(await bob.client.get(swaps()))).toBe('NOT_FOUND');
    const other = `/api/tenants/${randomUUID()}/deposit-swaps`;
    expect(errorCode(await bob.client.post(swaps(), body))).toBe('NOT_FOUND');
    expect(errorCode(await alice.client.post(other, body))).toBe('NOT_FOUND');
    expect(asker.opening).toEqual([]);

    const own = `/api/tenants/${(await bob.client.me()).tenants[0]?.id ?? ''}/deposit-swaps`;
    asker.opened = opened({ reference: 'ref-bob' });
    expect((await bob.client.post(own, body)).status).toBe(201);
    expect(depositSwapsResponse.parse((await bob.client.get(own)).body).swaps).toHaveLength(1);
    expect((await listed()).some(({ reference }) => reference === 'ref-bob')).toBe(false);
    const gas = { provider: 'jupiter', sell: usdcSolana.asset, amount: '1', expectedBuy: '1' };
    expect(errorCode(await bob.client.post(`${own}/gas`, gas))).toBe('NOT_FOUND');
  });

  it('gives no more addresses to who asks and never uses them, until a deposit comes', async () => {
    const invite = (await alice.client.post('/api/invites', {})).body as CreateInviteResponse;
    const { client } = await acceptInvite(t.app, invite.url, 'Carol asks a lot');
    const tenantId = (await client.me()).tenants[0]?.id ?? '';
    const own = `/api/tenants/${tenantId}/deposit-swaps`;
    for (let asked = 0; asked < MAX_UNUSED_SWAPS; asked += 1) {
      asker.opened = opened({ reference: `ref-unused-${String(asked)}` });
      expect((await client.post(own, body)).status).toBe(201);
    }
    expect(errorCode(await client.post(own, body))).toBe('SWAP_REFUSED');
    const { swaps: all } = depositSwapsResponse.parse((await client.get(own)).body);
    await withTenant(t.database.db, { tenantId }, (tx) =>
      tx
        .update(schema.depositSwapProgress)
        .set({ stage: 'swapping', seenAt: new Date() })
        .where(eq(schema.depositSwapProgress.swapId, all[0]?.id ?? '')),
    );
    asker.opened = opened({ reference: 'ref-used-one' });
    expect((await client.post(own, body)).status).toBe(201);
  });
});

describe('a swap through an address of ours (ADR 0063)', () => {
  const OWN = '/api/deposit-swaps/own';
  const SOLANA = '5Q544fKrFoe6tsEbD7S8EmxGTJYAKtTVhAW5Q5pge4j1';
  /** 3 SOL: 300 dollars. */
  const pair = { sell: sol.asset, buy: usdcSolana.asset, amount: '3000000000' };
  const body = { ...pair, provider: 'jupiter', expectedBuy: '299500000', recipient: SOLANA, refundTo: SOLANA };
  const swaps = (): string => `/api/tenants/${alice.me.tenants[0]?.id ?? ''}/deposit-swaps`;
  const opens = async (amount: string): Promise<boolean | undefined> => {
    const answer = await alice.client.post(QUOTE, { ...pair, amount, withFee: false });
    return depositSwapQuoteResponse.parse(answer.body).routes[0]?.opens;
  };

  beforeEach(() => {
    asker.opening.length = 0;
    depositSwapSigner.refusal = undefined;
    const quote = {
      provider: 'jupiter',
      expectedBuy: '299500000',
      minBuy: '296505000',
      seconds: 60,
      opens: true,
      accountCost: null,
      comesBack: null,
    };
    asker.answer = { ...ANSWER, quotes: [quote], missing: [] };
  });

  it('opens nothing until the operator has made and confirmed the phrase', async () => {
    expect(await opens(pair.amount)).toBe(false);
    const later = await loginWithPasskey(t.app, alice.authenticator);
    expect(errorCode(await later.post(`${OWN}/phrase`, {}))).toBe('REAUTH_REQUIRED');
    const created = await alice.client.post(`${OWN}/phrase`, {});
    expect(created.status).toBe(201);
    expect(ownSwapPhraseResponse.parse(created.body).confirmPositions).toEqual([1, 2]);
    expect(ownSwapsResponse.parse((await alice.client.get(OWN)).body).state).toBe('unconfirmed');
    const confirm = (second: string) => {
      const answers = [
        { position: 1, word: 'one' },
        { position: 2, word: second },
      ];
      return alice.client.post(`${OWN}/phrase/confirm`, { answers });
    };
    expect(errorCode(await confirm('three'))).toBe('SWAP_REFUSED');
    const panel = ownSwapsResponse.parse((await confirm('two')).body);
    expect(panel).toMatchObject({ state: 'ready', limits: { perSwap: '500' } });
    expect(panel.gas.map((g) => g.network)).toEqual(['Ethereum', 'Arbitrum', 'Solana']);
  });

  it('can be opened up to the limit of the signer', async () => {
    expect(await opens(pair.amount)).toBe(true);
    expect(await opens('5100000000')).toBe(false);
  });

  it('takes a coin that the services only deliver, for one of the same network', async () => {
    const pair = { sell: WBTC, buy: DEPOSIT_SWAP_COINS.usdcArbitrum.asset, amount: '100000', withFee: false };
    expect((await alice.client.post(QUOTE, pair)).status).toBe(200);
    expect(errorCode(await alice.client.post(QUOTE, { ...pair, buy: BASE_ODD }))).toBe('SWAP_REFUSED');
    const { sell, buy, amount } = pair;
    const sold = { provider: 'near-intents', sell, buy, amount, expectedBuy: '1', recipient: EVM, refundTo: EVM };
    expect(errorCode(await alice.client.post(swaps(), sold))).toBe('SWAP_REFUSED');
    expect(asker.opening).toEqual([]);
  });

  it('agrees the price, has the terms written down and leaves the swap to the engine', async () => {
    const answer = await alice.client.post(swaps(), body);
    expect(answer.status).toBe(201);
    const swap = depositSwapView.parse(answer.body);
    expect(swap).toMatchObject({
      signed: true,
      depositAddress: OUR_ADDRESS,
      expectedBuy: '299000000',
      minBuy: '296010000',
      status: { stage: 'waiting', silent: false },
    });
    expect(asker.opening).toEqual([{ ...body, keepBps: 0, feeTo: null }]);
    const ctx = { tenantId: alice.me.tenants[0]?.id ?? '' };
    expect(depositSwapSigner.tickets).toMatchObject([
      { id: swap.id, ...ctx, chain: 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp', minBuy: '296010000', refundTo: SOLANA },
    ]);
    const { depositSwapProgress, depositSwapRuns } = schema;
    const [progress, run] = await withTenant(t.database.db, ctx, async (tx) => [
      await tx.select().from(depositSwapProgress).where(eq(depositSwapProgress.swapId, swap.id)),
      await tx.select().from(depositSwapRuns).where(eq(depositSwapRuns.swapId, swap.id)),
    ]);
    // The worker follows only the swaps of a service.
    expect(progress).toMatchObject([{ nextLookAt: null }]);
    expect(run).toMatchObject([{ expiresAt: depositSwapSigner.tickets[0]?.expiresAt }]);
    // The gas put forward goes back to its wallet: 0.0015 of 3 SOL is five basis points, the least that lets it go.
    expect(depositSwapSigner.tickets).toMatchObject([{ feeBps: 5, feeTo: OUR_ADDRESS }]);
    expect(run).toMatchObject([{ gasKept: '1500000', feeKept: '0', keptTo: OUR_ADDRESS }]);
    expect(run[0]?.nextStepAt).not.toBeNull();
  });

  it('shows the address again while the rest of a deposit can still come', async () => {
    const { id } = depositSwapView.parse((await alice.client.post(swaps(), body)).body);
    const shownAt = async (stage: string): Promise<string | null | undefined> => {
      await withTenant(t.database.db, { tenantId: alice.me.tenants[0]?.id ?? '' }, async (tx) => {
        await tx
          .update(schema.depositSwapProgress)
          .set({ stage, received: '1' })
          .where(eq(schema.depositSwapProgress.swapId, id));
      });
      const { swaps: listed } = depositSwapsResponse.parse((await alice.client.get(swaps())).body);
      return listed.find((s) => s.id === id)?.depositAddress;
    };
    expect(await shownAt('incomplete')).toBe(OUR_ADDRESS);
    expect(await shownAt('received')).toBeNull();
  });

  it('tells the operator what each of its transactions cost', async () => {
    const { id } = depositSwapView.parse((await alice.client.post(swaps(), body)).body);
    const tenantId = alice.me.tenants[0]?.id ?? '';
    const at = new Date();
    const moved = { tenantId, swapId: id, amount: '1', fee: '1', signed: 'secret', sentAt: at, endedAt: at };
    await withTenant(t.database.db, { tenantId }, (tx) =>
      tx.insert(schema.depositSwapTransactions).values([
        { ...moved, purpose: 'swap', provider: 'jupiter', hash: 'a', status: 'confirmed', paid: '9', paidUsd: '0.002' },
        { ...moved, purpose: 'deliver', hash: 'b', status: 'confirmed' },
      ]),
    );
    const answer = await alice.client.get(`${OWN}/costs`);
    expect(JSON.stringify(answer.body)).not.toContain('secret');
    const costs = ownSwapCostsResponse.parse(answer.body);
    expect(costs.swaps.find((swap) => swap.id === id)).toMatchObject({
      sell: { symbol: 'SOL', network: 'Solana' },
      // The cost of the second one is still to be read.
      spent: { networkUsd: '0.002', complete: false },
      transactions: [
        { purpose: 'swap', provider: 'jupiter', status: 'confirmed' },
        { purpose: 'deliver', paidUsd: null },
      ],
    });
  });

  it('carries the code of the link it came through, once the operator approved that link', async () => {
    const { db } = t.database;
    const ctx = { tenantId: alice.me.tenants[0]?.id ?? '', userId: alice.me.user.id };
    const inviter = randomUUID();
    const code = 'invite22';
    await withUser(db, inviter, async (tx) => {
      await tx.insert(schema.users).values({ id: inviter, displayName: 'Invites' });
      await saveSwapReferrer(tx, { userId: inviter, code, payoutAddress: EVM });
    });
    const opened = async (referral?: string) => {
      const answer = await alice.client.post(swaps(), { ...body, ...(referral && { referral }) });
      const { id } = depositSwapView.parse(answer.body);
      const [row] = await withTenant(db, ctx, (tx) =>
        tx.select().from(schema.depositSwaps).where(eq(schema.depositSwaps.id, id)),
      );
      return row?.referralCode;
    };
    expect(await opened(code)).toBeNull();
    expect(await withUser(db, ctx.userId, (tx) => decideSwapReferrer(tx, inviter, true))).toBe(true);
    expect([await opened(code), await opened('nobody22'), await opened()]).toEqual([code, null, null]);
    expect((await alice.client.post(swaps(), { ...body, referral: 'NOT A CODE' })).status).toBe(400);
  });

  it('turns a token of the gas wallet into gas, and tells nobody to send anything', async () => {
    depositSwapSigner.tickets.length = 0;
    const refill = { provider: 'jupiter', sell: usdcSolana.asset, amount: '40000000', expectedBuy: '399000000' };
    const agreed = asker.agreed;
    asker.agreed = { ...agreed, expectedBuy: '398000000', minBuy: '394000000', gasKept: '500000' } as typeof agreed;
    const later = await loginWithPasskey(t.app, alice.authenticator);
    expect(errorCode(await later.post(`${swaps()}/gas`, refill))).toBe('REAUTH_REQUIRED');
    for (const wrong of [
      { amount: '40000001' },
      { sell: sol.asset },
      // Not a route we sign, and one of another network.
      { provider: 'relay' },
      { provider: 'velora' },
    ]) {
      expect(errorCode(await alice.client.post(`${swaps()}/gas`, { ...refill, ...wrong }))).toBe('SWAP_REFUSED');
    }
    expect(asker.opening).toEqual([]);

    const answer = await alice.client.post(`${swaps()}/gas`, refill);
    asker.agreed = agreed;
    expect(answer.status).toBe(201);
    const swap = depositSwapView.parse(answer.body);
    const wallet = { recipient: OUR_ADDRESS, refundTo: OUR_ADDRESS };
    expect(swap).toMatchObject({ ...wallet, buy: sol.asset, fromGasWallet: true, depositAddress: null });
    // Whatever it can give goes back to the gas wallet: the signer lets nothing else leave it.
    expect(depositSwapSigner.tickets).toMatchObject([{ ...wallet, feeTo: OUR_ADDRESS, sellAsset: usdcSolana.asset }]);
    const listed = depositSwapsResponse.parse((await alice.client.get(swaps())).body).swaps;
    expect(listed.find(({ id }) => id === swap.id)).toMatchObject({ fromGasWallet: true, depositAddress: null });
    expect(listed.filter(({ fromGasWallet }) => fromGasWallet)).toHaveLength(1);

    // Of what comes back to the wallet, only what the swaps of the users left there counts as gas paid back.
    const ctx = { tenantId: alice.me.tenants[0]?.id ?? '' };
    const cameBack = (swapId: string, amount: string) =>
      withTenant(t.database.db, ctx, (tx) =>
        tx.insert(schema.depositSwapTransactions).values({
          ...ctx,
          ...{ swapId, purpose: 'fee', amount, fee: '5000', hash: swapId, signed: 'bytes', status: 'confirmed' },
          ...{ sentAt: new Date(), endedAt: new Date() },
        }),
      );
    const ofUser = listed.find(({ sell, signed }) => signed && sell === sol.asset);
    await cameBack(ofUser?.id ?? '', '1500000');
    await cameBack(swap.id, '500000');
    const { kept } = ownSwapsResponse.parse((await alice.client.get(OWN)).body);
    expect(kept).toMatchObject([{ asset: sol.asset, swaps: 1, gas: '1500000', held: '7' }]);
  });

  it('charges our fee from when the operator says where it goes, and never on our own coins', async () => {
    const ACCOUNT = '/api/deposit-swaps/fee/account';
    const HELD = '/api/deposit-swaps/fee/held';
    const later = await loginWithPasskey(t.app, alice.authenticator);
    expect(errorCode(await later.put(ACCOUNT, { address: EVM }))).toBe('REAUTH_REQUIRED');
    expect((await alice.client.get(HELD)).body).toEqual({ services: [] });
    for (const address of [usdcSolana, usdcEthereum].map(({ asset }) => asset.split(':').at(-1)).concat('0x12')) {
      expect(errorCode(await alice.client.put(ACCOUNT, { address }))).toBe('INVALID_WALLET');
    }
    const account = EVM.toLowerCase();
    const chosen = swapFeeResponse.parse((await alice.client.put(ACCOUNT, { address: EVM })).body);
    expect(chosen).toEqual({ keepBps: 100, maxBps: 1000, account, solanaAccount: null, thorchainAccount: null });
    expect((await alice.client.get(HELD)).body).toMatchObject({ services: [{ held: null }, { id: 'relay' }] });
    expect(asker.accounts).toEqual([account]);

    asker.asked.length = 0;
    await alice.client.post(QUOTE, CHARGED);
    expect(asker.asked).toMatchObject([{ keepBps: 100, off: ['thorchain'] }]);

    // THORChain pays on its own network alone: without a wallet there it would win by not paying us.
    const onThorchain = { ...body, provider: 'thorchain' };
    asker.opening.length = 0;
    expect(errorCode(await alice.client.post(swaps(), onThorchain))).toBe('SWAP_REFUSED');
    expect(asker.opening).toEqual([]);
    for (const address of [THORCHAIN_WALLET.slice(0, -1), THORCHAIN_WALLET.replace('dhey', 'dhez')]) {
      expect(errorCode(await alice.client.put(ACCOUNT, { address }))).toBe('INVALID_WALLET');
    }
    const third = swapFeeResponse.parse((await alice.client.put(ACCOUNT, { address: THORCHAIN_WALLET })).body);
    expect(third).toMatchObject({ account, solanaAccount: null, thorchainAccount: THORCHAIN_WALLET });
    asker.asked.length = 0;
    await alice.client.post(QUOTE, CHARGED);
    expect(asker.asked).toMatchObject([{ keepBps: 100, off: [] }]);
    asker.opened = opened({ reference: 'ref-thorchain-fee' });
    expect((await alice.client.post(swaps(), onThorchain)).status).toBe(201);
    expect(asker.opening).toMatchObject([{ keepBps: 100, feeTo: THORCHAIN_WALLET }]);

    const ctx = { tenantId: alice.me.tenants[0]?.id ?? '' };
    const savedFee = async (answer: { body: unknown }) => {
      const { id } = depositSwapView.parse(answer.body);
      return withTenant(t.database.db, ctx, async (tx) => {
        const { depositSwapRuns, depositSwaps } = schema;
        const [swap] = await tx.select().from(depositSwaps).where(eq(depositSwaps.id, id));
        const [run] = await tx.select().from(depositSwapRuns).where(eq(depositSwapRuns.swapId, id));
        return [swap?.appFeeBps, run?.gasKept, run?.feeKept, run?.feeTo];
      });
    };
    const agreed = asker.agreed;
    asker.opening.length = 0;
    depositSwapSigner.tickets.length = 0;
    asker.agreed = { ...agreed, feeKept: '30000000', feeApart: true } as typeof agreed;
    // Without a wallet of Solana the fee goes with the gas.
    expect(await savedFee(await alice.client.post(swaps(), body))).toEqual([100, '1500000', '30000000', null]);
    // 0.0315 of 3 SOL: the gas and the fee, and no more than that may leave.
    expect(depositSwapSigner.tickets.splice(0)).toMatchObject([{ feeBps: 105, feeTo: OUR_ADDRESS, repayBps: 0 }]);
    const both = swapFeeResponse.parse((await alice.client.put(ACCOUNT, { address: SOLANA })).body);
    expect(both).toMatchObject({ account, solanaAccount: SOLANA });
    const apart = await alice.client.post(swaps(), body);
    expect(await savedFee(apart)).toEqual([100, '1500000', '30000000', SOLANA]);
    expect(depositSwapSigner.tickets.splice(0)).toMatchObject([{ feeBps: 100, feeTo: SOLANA, repayBps: 5 }]);
    await alice.client.put(ACCOUNT, { address: EVM });
    expect((await alice.client.get('/api/deposit-swaps/fee')).body).toMatchObject({ account, solanaAccount: SOLANA });
    // What reached the operator is told apart from what is in the gas wallet.
    const { id: swapId } = depositSwapView.parse(apart.body);
    const landed = { ...ctx, swapId, fee: '5000', signed: 'bytes', status: 'confirmed' };
    const times = { sentAt: new Date(), endedAt: new Date() };
    await withTenant(t.database.db, ctx, (tx) =>
      tx.insert(schema.depositSwapTransactions).values([
        { ...landed, ...times, purpose: 'repay', amount: '1500000', hash: 'repaid' },
        { ...landed, ...times, purpose: 'fee', amount: '30000000', hash: 'sent' },
      ]),
    );
    const { kept } = ownSwapsResponse.parse((await alice.client.get(OWN)).body);
    expect(kept.find(({ asset }) => asset === sol.asset)).toMatchObject({ gas: '3000000', fee: '0', sent: '30000000' });
    // Not worth a transaction of its own: they go together, whatever the wallets.
    asker.agreed = { ...agreed, feeKept: '30000' } as typeof agreed;
    expect(await savedFee(await alice.client.post(swaps(), body))).toEqual([100, '1500000', '30000', null]);
    // Too little to be worth sending: nothing is taken, and nothing is written as if it was.
    asker.agreed = { ...agreed, gasKept: '0' } as typeof agreed;
    expect(await savedFee(await alice.client.post(swaps(), body))).toEqual([0, '0', '0', null]);
    asker.agreed = agreed;
    const refill = { provider: 'jupiter', sell: usdcSolana.asset, amount: '40000000', expectedBuy: '299000000' };
    expect(await savedFee(await alice.client.post(`${swaps()}/gas`, refill))).toEqual([0, '1500000', '0', null]);
    asker.opened = {
      ...{ status: 'opened', depositAddress: SOLANA, reference: 'with-fee', proof: '{}', seconds: 30 },
      ...{
        sellAmount: body.amount,
        expectedBuy: '299000000',
        minBuy: '296000000',
        depositBefore: new Date(Date.now() + 60_000).toISOString(),
      },
    };
    // NEAR Intents is asked for twice as much, as it keeps half: what was asked is what is written.
    const service = { ...body, provider: 'near-intents' };
    expect(await savedFee(await alice.client.post(swaps(), service))).toEqual([200, undefined, undefined, undefined]);
    expect(asker.opening.map(({ keepBps, feeTo }) => [keepBps, feeTo])).toEqual([
      [100, account],
      [100, account],
      [100, account],
      [100, account],
      [0, null],
      [100, account],
    ]);
  });

  it('saves nothing when the price moved or the signer says no', async () => {
    const count = async () => depositSwapsResponse.parse((await alice.client.get(swaps())).body).swaps.length;
    const before = await count();
    depositSwapSigner.refusal = new PlatformLimitError('over the limit');
    expect(errorCode(await alice.client.post(swaps(), body))).toBe('SWAP_REFUSED');
    asker.agreed = { status: 'refused', reason: 'price-moved' };
    expect(errorCode(await alice.client.post(swaps(), body))).toBe('SWAP_REFUSED');
    expect(await count()).toBe(before);
  });

  it('is stopped at once by the operator, and starts again with a passkey', async () => {
    const later = await loginWithPasskey(t.app, alice.authenticator);
    const paused = await later.put(`${OWN}/pause`, { paused: true });
    expect(ownSwapsResponse.parse(paused.body).state).toBe('paused');
    expect(await opens(pair.amount)).toBe(false);
    expect(errorCode(await later.put(`${OWN}/pause`, { paused: false }))).toBe('REAUTH_REQUIRED');
    const resumed = await alice.client.put(`${OWN}/pause`, { paused: false });
    expect(ownSwapsResponse.parse(resumed.body).state).toBe('ready');
  });

  it('has no panel for anybody else', async () => {
    const invite = (await alice.client.post('/api/invites', {})).body as CreateInviteResponse;
    const bob = (await acceptInvite(t.app, invite.url, 'Bob own swaps')).client;
    expect(errorCode(await bob.get(OWN))).toBe('NOT_FOUND');
    expect(errorCode(await bob.post(`${OWN}/phrase`, {}))).toBe('NOT_FOUND');
    expect(errorCode(await bob.put(`${OWN}/pause`, { paused: true }))).toBe('NOT_FOUND');
  });
});
