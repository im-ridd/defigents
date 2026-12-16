import type {
  CreatedManagedWalletResponse,
  CreateInviteResponse,
  ManagedWalletView,
  SwapOrderResponse,
  SwapOrdersResponse,
  SwapQuoteResponse,
  SwapTokensResponse,
} from '@defigents/api-contract';
import { createTelegramLinkCode, dueAlerts, linkTelegramChat, schema, withTenant, withUser } from '@defigents/db';
import { queryAsOwner } from '@defigents/db/testing';
import type { QuoteSwapData, QuoteSwapResult } from '@defigents/jobs';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from 'vitest';
import type { SwapQuoter } from '../src/agents/swap-quoter.ts';
import type { EngineWaker } from '../src/agents/trading.ts';
import { SwapsUnavailableError } from '../src/errors.ts';
import { FakeSigner } from './support/fake-signer.ts';
import {
  acceptInvite,
  errorCode,
  loginWithPasskey,
  setupAccount,
  startApp,
  type Account,
  type ApiResponse,
  type TestApp,
  type TestClient,
} from './support/harness.ts';

const ARBITRUM = 'eip155:42161';
const token = (): string => `${ARBITRUM}/erc20:0x${randomUUID().replaceAll('-', '')}00000000`;
const USDX = token();
const WETX = token();
const NOPRICE = token();

class FakeQuoter implements SwapQuoter {
  next: QuoteSwapResult = {
    status: 'quoted',
    provider: 'kyberswap',
    router: '0x6131b5fae19ea4f9d964eac0408e4408b66337b5',
    expectedBuy: '25000000000000000',
    minBuy: '24875000000000000',
    networkFeeInBuy: '10000000000000',
    approval: true,
  };
  down = false;
  readonly asked: QuoteSwapData[] = [];

  quote(data: QuoteSwapData): Promise<QuoteSwapResult> {
    this.asked.push(data);
    if (this.down) return Promise.reject(new SwapsUnavailableError());
    return Promise.resolve(this.next);
  }
}

class RecordingWaker implements EngineWaker {
  readonly woken: { tenantId: string; walletId: string }[] = [];

  wake(ref: { tenantId: string; walletId: string }): Promise<void> {
    this.woken.push(ref);
    return Promise.resolve();
  }
}

const signer = new FakeSigner();
const quoter = new FakeQuoter();
const waker = new RecordingWaker();
let t: TestApp;
let alice: Account;
let tenant: string;
let stranger: TestClient;
let wallet: ManagedWalletView;
const chatId = '5550088';

const agents = (): string => `/api/tenants/${tenant}/agents`;
const swaps = (): string => `${agents()}/wallets/${wallet.id}/swaps`;
/** 100 USDX for at least 0.024875 WETX (at 4000 USD: 99.5 USD). */
const ask = { chain: ARBITRUM, sell: USDX, buy: WETX, amount: '100000000', slippageBps: 50 };
const accepted = { ...ask, quotedBuy: '25000000000000000', minBuy: '24875000000000000' };

function expectStatus(response: ApiResponse, status: number): void {
  expect(response.status, JSON.stringify(response.body)).toBe(status);
}

async function swapMandates(): Promise<(typeof schema.tradeMandates.$inferSelect)[]> {
  const rows = await withTenant(t.database.db, { tenantId: tenant }, (tx) => tx.select().from(schema.tradeMandates));
  return rows.filter((m) => m.kind === 'swap');
}

beforeAll(async () => {
  const owner = inject('ownerUrl');
  await queryAsOwner(
    owner,
    `INSERT INTO assets (id, chain_id, symbol, name, decimals, spam, source) VALUES
       ($1, '${ARBITRUM}', 'USDX', 'USD X', 6, false, 'test'),
       ($2, '${ARBITRUM}', 'WETX', 'Wrapped X', 18, false, 'test'),
       ($3, '${ARBITRUM}', 'NOPE', 'No price', 18, false, 'test')`,
    [USDX, WETX, NOPRICE],
  );
  await queryAsOwner(
    owner,
    `INSERT INTO prices (asset_id, ts, usd, source) VALUES ($1, now(), '1', 'test'), ($2, now(), '4000', 'test')`,
    [USDX, WETX],
  );
  t = await startApp({}, { signer, swapQuoter: quoter, engineWaker: waker });
  alice = await setupAccount(t.app, 'Alice swaps');
  tenant = alice.me.tenants[0]?.id ?? '';
  const invite = (await alice.client.post('/api/invites', {})).body as CreateInviteResponse;
  stranger = (await acceptInvite(t.app, invite.url, 'Bob elsewhere')).client;
  const aliceId = alice.me.user.id;
  await withUser(t.database.db, aliceId, (tx) =>
    createTelegramLinkCode(tx, aliceId, 'alice-swaps-link-code', new Date(Date.now() + 60_000)),
  );
  expect(await linkTelegramChat(t.database.db, 'alice-swaps-link-code', chatId, undefined)).toBe(aliceId);
  await signer.initialize('correct horse battery staple, twice');
  expectStatus(await alice.client.post(`${agents()}/activate`, { noticeVersion: 1 }), 200);
  const created = (await alice.client.post(`${agents()}/wallets`, { name: 'Swaps', goal: 'trading' }))
    .body as CreatedManagedWalletResponse;
  const words = created.phrase.split(' ');
  const confirmed = await alice.client.post(`${agents()}/wallets/${created.wallet.id}/confirm`, {
    answers: created.confirmPositions.map((position) => ({ position, word: words[position - 1] ?? '' })),
  });
  expectStatus(confirmed, 200);
  wallet = confirmed.body as ManagedWalletView;
});

afterAll(async () => {
  await t.close();
});

beforeEach(() => {
  quoter.down = false;
});

describe('swaps of managed wallets (Agents 3-8b)', () => {
  it('offers the tokens of each chain a route serves, the chain coin first', async () => {
    const response = await alice.client.get(`${agents()}/swaps/tokens`);
    expectStatus(response, 200);
    const { chains } = response.body as SwapTokensResponse;
    const arbitrum = chains.find((c) => c.chain === ARBITRUM);
    expect(arbitrum?.name).toBe('Arbitrum One');
    expect(arbitrum?.tokens[0]).toMatchObject({ asset: `${ARBITRUM}/slip44:60`, symbol: 'ETH', decimals: 18 });
    expect(arbitrum?.tokens.map((t) => t.symbol)).toContain('USDC');
    expect(chains.map((c) => c.chain)).not.toContain('eip155:100');
    expect(errorCode(await stranger.get(`/api/tenants/${tenant}/agents/swaps/tokens`))).toBe('NOT_FOUND');
  });

  it('quotes through the worker with the wallet as taker, and values the swap in USD', async () => {
    const response = await alice.client.post(`${swaps()}/quote`, ask);
    expectStatus(response, 200);
    expect(response.body as SwapQuoteResponse).toEqual({
      provider: 'kyberswap',
      expectedBuy: '25000000000000000',
      minBuy: '24875000000000000',
      networkFeeInBuy: '10000000000000',
      approval: true,
      valueUsd: '100',
      maxSwapUsd: '500',
    });
    expect(quoter.asked.at(-1)).toEqual({ ...ask, wallet: wallet.evmAddress?.toLowerCase() });
    expect(errorCode(await stranger.post(`${swaps()}/quote`, ask))).toBe('NOT_FOUND');
    expect(errorCode(await alice.client.post(`${swaps()}/quote`, { ...ask, buy: USDX }))).toBe('INVALID_INPUT');
  });

  it('says why a quote cannot be had', async () => {
    quoter.next = { status: 'refused', reason: 'no-route', message: 'nothing' };
    const refused = await alice.client.post(`${swaps()}/quote`, ask);
    expect([refused.status, errorCode(refused)]).toEqual([422, 'SWAP_REFUSED']);
    quoter.down = true;
    expect(errorCode(await alice.client.post(`${swaps()}/quote`, ask))).toBe('SWAPS_UNAVAILABLE');
    quoter.next = new FakeQuoter().next;
  });

  it('places a swap with a fresh passkey under a one-time mandate, tells the members and wakes the engine', async () => {
    const later = await loginWithPasskey(t.app, alice.authenticator);
    expect(errorCode(await later.post(swaps(), accepted))).toBe('REAUTH_REQUIRED');
    const response = await alice.client.post(swaps(), accepted);
    expectStatus(response, 201);
    const { swap } = response.body as SwapOrderResponse;
    expect(swap).toMatchObject({
      chain: ARBITRUM,
      sell: USDX,
      buy: WETX,
      amount: '100000000',
      minBuy: '24875000000000000',
      quotedBuy: '25000000000000000',
      status: 'pending',
      cancellable: true,
      cancelRequested: false,
      provider: null,
    });
    const [mandate] = await swapMandates();
    expect(mandate).toMatchObject({
      walletId: wallet.id,
      venue: ARBITRUM,
      network: 'mainnet',
      sellAsset: USDX,
      buyAsset: WETX,
      maxSell: '100000000',
      minBuy: '24875000000000000',
      reduceOnly: false,
    });
    const lifetime = (mandate?.expiresAt.getTime() ?? 0) - Date.now();
    expect(lifetime).toBeGreaterThan(14 * 60_000);
    expect(lifetime).toBeLessThanOrEqual(15 * 60_000);
    expect(waker.woken.at(-1)).toEqual({ tenantId: tenant, walletId: wallet.id });
    const told = (await dueAlerts(t.database.db, 100)).filter((a) => a.chatId === chatId);
    expect(told.map((a) => a.data)).toContainEqual({
      stage: 'placed',
      wallet: 'Swaps',
      network: 'Arbitrum One',
      sold: '100',
      sellSymbol: 'USDX',
      minimum: '0.024875',
      buySymbol: 'WETX',
      reason: null,
      order: null,
    });
    const list = await alice.client.get(swaps());
    expectStatus(list, 200);
    expect((list.body as SwapOrdersResponse).swaps.map((s) => s.id)).toContain(swap.id);
  });

  it('refuses a swap over the cap, one that cannot be valued, or a least below the slippage', async () => {
    const big = { ...accepted, amount: '600000000', quotedBuy: '150000000000000000', minBuy: '149250000000000000' };
    const over = await alice.client.post(swaps(), big);
    expect([over.status, errorCode(over)]).toEqual([429, 'PLATFORM_LIMIT']);
    const unpriced = await alice.client.post(swaps(), { ...accepted, sell: NOPRICE, buy: token() });
    expect(errorCode(unpriced)).toBe('SWAP_REFUSED');
    const loose = await alice.client.post(swaps(), { ...accepted, minBuy: '20000000000000000' });
    expect(errorCode(loose)).toBe('SWAP_REFUSED');
    expect(errorCode(await alice.client.post(swaps(), { ...accepted, minBuy: '30000000000000000' }))).toBe(
      'INVALID_INPUT',
    );
    expect(await swapMandates()).toHaveLength(1);
  });

  it('cancels a swap not yet on its way, once; nothing new while paused', async () => {
    const { swap } = (await alice.client.post(swaps(), accepted)).body as SwapOrderResponse;
    const cancelled = await alice.client.post(`${swaps()}/${swap.id}/cancel`, {});
    expectStatus(cancelled, 200);
    expect((cancelled.body as SwapOrderResponse).swap).toMatchObject({ cancelRequested: true, cancellable: false });
    expect(errorCode(await alice.client.post(`${swaps()}/${swap.id}/cancel`, {}))).toBe('SWAP_NOT_CANCELLABLE');
    expect(errorCode(await alice.client.post(`${swaps()}/${randomUUID()}/cancel`, {}))).toBe('NOT_FOUND');
    expect(errorCode(await stranger.post(`${swaps()}/${swap.id}/cancel`, {}))).toBe('NOT_FOUND');

    expectStatus(await alice.client.post(`${agents()}/wallets/${wallet.id}/pause`, {}), 200);
    expect(errorCode(await alice.client.post(swaps(), accepted))).toBe('WALLET_PAUSED');
    expectStatus(await alice.client.post(`${agents()}/wallets/${wallet.id}/resume`, {}), 200);
  });
});

describe('synthetic swap orders (Agents 3-9)', () => {
  const orders = (): string => `${swaps()}/orders`;
  /** Sell 0.02 WETX (80 USD) if it falls to 3800 USDX, at 3780 or better. */
  const stop = { chain: ARBITRUM, sell: WETX, buy: USDX, amount: '20000000000000000', kind: 'stop-loss' };
  const prices = { triggerPrice: '3800', worstPrice: '3780' };

  it('arms an order with a passkey under a mandate at the worst price, for the days chosen', async () => {
    const later = await loginWithPasskey(t.app, alice.authenticator);
    expect(errorCode(await later.post(orders(), { ...stop, ...prices }))).toBe('REAUTH_REQUIRED');
    const before = (await swapMandates()).length;
    const response = await alice.client.post(orders(), { ...stop, ...prices, days: 3 });
    expectStatus(response, 201);
    const { swap } = response.body as SwapOrderResponse;
    expect(swap).toMatchObject({
      status: 'armed',
      kind: 'stop-loss',
      triggerPrice: '3800',
      worstPrice: '3780',
      minBuy: '75600000',
      quotedBuy: '76000000',
      slippageBps: 53,
      triggeredAt: null,
      missedAt: null,
      cancellable: true,
    });
    const mandates = await swapMandates();
    expect(mandates).toHaveLength(before + 1);
    const mandate = mandates.find((m) => m.sellAsset === WETX);
    expect(mandate).toMatchObject({ maxSell: '20000000000000000', minBuy: '75600000', buyAsset: USDX });
    const lifetime = (mandate?.expiresAt.getTime() ?? 0) - Date.now();
    expect(lifetime).toBeGreaterThan(3 * 86_400_000 - 60_000);
    expect(lifetime).toBeLessThanOrEqual(3 * 86_400_000);
    const told = (await dueAlerts(t.database.db, 100)).filter((a) => a.chatId === chatId);
    expect(told.map((a) => a.data)).toContainEqual(
      expect.objectContaining({
        stage: 'placed',
        order: { kind: 'stop-loss', pricedSymbol: 'WETX', otherSymbol: 'USDX', trigger: '3800', seen: null },
      }),
    );
    const cancelled = await alice.client.post(`${swaps()}/${swap.id}/cancel`, {});
    expect((cancelled.body as SwapOrderResponse).swap).toMatchObject({ status: 'armed', cancelRequested: true });
  });

  it('prices a limit buy in the token bought, the least bought rounded up', async () => {
    const buy = {
      chain: ARBITRUM,
      sell: USDX,
      buy: WETX,
      amount: '100000000',
      kind: 'limit-buy',
      triggerPrice: '3500',
      worstPrice: '3535',
    };
    const response = await alice.client.post(orders(), buy);
    expectStatus(response, 201);
    expect((response.body as SwapOrderResponse).swap).toMatchObject({
      minBuy: '28288543140028289',
      quotedBuy: '28571428571428571',
      slippageBps: 100,
    });
  });

  it('refuses prices that do not fit, an order over the cap, and tokens it does not know', async () => {
    const wrong = await alice.client.post(orders(), { ...stop, triggerPrice: '3800', worstPrice: '3801' });
    expect([wrong.status, errorCode(wrong)]).toEqual([422, 'SWAP_REFUSED']);
    expect(errorCode(await alice.client.post(orders(), { ...stop, triggerPrice: '3800', worstPrice: '3000' }))).toBe(
      'SWAP_REFUSED',
    );
    const big = await alice.client.post(orders(), { ...stop, ...prices, amount: '1000000000000000000' });
    expect(errorCode(big)).toBe('PLATFORM_LIMIT');
    const unknown = await alice.client.post(orders(), { ...stop, ...prices, sell: token() });
    expect(errorCode(unknown)).toBe('SWAP_REFUSED');
    expect(errorCode(await alice.client.post(orders(), { ...stop, ...prices, kind: 'trailing' }))).toBe(
      'INVALID_INPUT',
    );
    expect(errorCode(await alice.client.post(orders(), { ...stop, triggerPrice: '0', worstPrice: '0' }))).toBe(
      'INVALID_INPUT',
    );
    expect(errorCode(await alice.client.post(orders(), { ...stop, ...prices, days: 31 }))).toBe('INVALID_INPUT');
    expect(errorCode(await stranger.post(orders(), { ...stop, ...prices }))).toBe('NOT_FOUND');
  });
});
