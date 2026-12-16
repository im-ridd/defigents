import type {
  CreatedManagedWalletResponse,
  CreateInviteResponse,
  ManagedWalletView,
  PlacedOrderResponse,
  TradeOrdersResponse,
  TradeOrderView,
  VenueMarketsResponse,
} from '@defigents/api-contract';
import { createTelegramLinkCode, dueAlerts, linkTelegramChat, schema, withTenant, withUser } from '@defigents/db';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { EngineWaker } from '../src/agents/trading.ts';
import { FakeVenueGateway } from './support/fake-network.ts';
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

const BTC = 'venue:hyperliquid/perp:BTC';

class RecordingWaker implements EngineWaker {
  readonly woken: { tenantId: string; walletId: string }[] = [];
  down = false;

  wake(ref: { tenantId: string; walletId: string }): Promise<void> {
    if (this.down) return Promise.reject(new Error('valkey is down'));
    this.woken.push(ref);
    return Promise.resolve();
  }
}

const signer = new FakeSigner();
const venue = new FakeVenueGateway();
const waker = new RecordingWaker();
let t: TestApp;
let alice: Account;
let tenant: string;
let stranger: TestClient;
let wallet: ManagedWalletView;
const chatId = '5550042';

const agents = (): string => `/api/tenants/${tenant}/agents`;
const hyperliquid = (): string => `${agents()}/wallets/${wallet.id}/venues/hyperliquid`;

function expectStatus(response: ApiResponse, status: number): void {
  expect(response.status, JSON.stringify(response.body)).toBe(status);
}

async function place(body: Record<string, unknown>, client: TestClient = alice.client): Promise<ApiResponse> {
  return client.post(`${hyperliquid()}/orders`, body);
}

async function placed(body: Record<string, unknown>): Promise<TradeOrderView[]> {
  const response = await place(body);
  expectStatus(response, 201);
  return (response.body as PlacedOrderResponse).orders;
}

async function mandates(): Promise<(typeof schema.tradeMandates.$inferSelect)[]> {
  return withTenant(t.database.db, { tenantId: tenant }, (tx) => tx.select().from(schema.tradeMandates));
}

async function auditActions(): Promise<string[]> {
  const rows = await withTenant(t.database.db, { tenantId: tenant }, (tx) =>
    tx.select({ action: schema.auditLog.action }).from(schema.auditLog).orderBy(schema.auditLog.seq),
  );
  return rows.map((r) => r.action);
}

beforeAll(async () => {
  t = await startApp({}, { signer, venueGateway: venue, engineWaker: waker });
  alice = await setupAccount(t.app, 'Alice trading');
  tenant = alice.me.tenants[0]?.id ?? '';
  const invite = (await alice.client.post('/api/invites', {})).body as CreateInviteResponse;
  stranger = (await acceptInvite(t.app, invite.url, 'Bob elsewhere')).client;
  const aliceId = alice.me.user.id;
  await withUser(t.database.db, aliceId, (tx) =>
    createTelegramLinkCode(tx, aliceId, 'alice-trading-link-code', new Date(Date.now() + 60_000)),
  );
  expect(await linkTelegramChat(t.database.db, 'alice-trading-link-code', chatId, undefined)).toBe(aliceId);
  await signer.initialize('correct horse battery staple, twice');
  expectStatus(await alice.client.post(`${agents()}/activate`, { noticeVersion: 1 }), 200);
  const created = (await alice.client.post(`${agents()}/wallets`, { name: 'Perps', goal: 'trading' }))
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
  venue.down = false;
  waker.down = false;
  signer.reachable = true;
});

describe('manual trading on Hyperliquid (Agents 3-6b)', () => {
  it('lists the markets with their rules, marks and the platform caps', async () => {
    const response = await alice.client.get(`${hyperliquid()}/markets`);
    expectStatus(response, 200);
    const markets = response.body as VenueMarketsResponse;
    expect(markets).toMatchObject({
      venue: 'venue:hyperliquid',
      network: 'mainnet',
      maxOrderNotional: '500',
      maxLeverage: 20,
      slippageBps: 100,
    });
    expect(markets.markets).toEqual([
      {
        market: BTC,
        symbol: 'BTC',
        lot: '0.00001',
        price: { kind: 'significant', figures: 5, maxDecimals: 1 },
        minNotional: '10',
        maxLeverage: 20,
        mark: '100000',
      },
      expect.objectContaining({ symbol: 'QUIET', maxLeverage: 3, mark: null }),
    ]);
    expect(errorCode(await stranger.get(`${hyperliquid()}/markets`))).toBe('NOT_FOUND');
  });

  it('asks to enable trading first, and a fresh passkey check for every order', async () => {
    const order = { market: BTC, side: 'buy', size: '0.001', type: 'market', leverage: 3 };
    expect(errorCode(await place(order))).toBe('TRADING_NOT_ENABLED');
    expectStatus(await alice.client.post(`${hyperliquid()}/trading`, {}), 200);
    const later = await loginWithPasskey(t.app, alice.authenticator);
    expect(errorCode(await place(order, later))).toBe('REAUTH_REQUIRED');
    expect(errorCode(await place(order, stranger))).toBe('NOT_FOUND');
    expect(await mandates()).toEqual([]);
  });

  it('writes a market buy with its stops, under a one-time mandate, and wakes the engine', async () => {
    const orders = await placed({
      market: BTC,
      side: 'buy',
      size: '0.001',
      type: 'market',
      leverage: 20,
      takeProfit: '110000',
      stopLoss: '95000',
    });
    const [entry, ...exits] = orders;
    expect(entry).toMatchObject({
      market: BTC,
      side: 'buy',
      size: '0.001',
      filled: '0',
      type: 'market',
      price: '101000',
      reduceOnly: false,
      leverage: 20,
      parentId: null,
      status: 'pending',
      cancelRequested: false,
    });
    expect(exits).toEqual([
      expect.objectContaining({ type: 'take-profit', side: 'sell', triggerPrice: '110000', reduceOnly: true }),
      expect.objectContaining({ type: 'stop', side: 'sell', triggerPrice: '95000', reduceOnly: true }),
    ]);
    expect(exits.map((exit) => exit.parentId)).toEqual([entry?.id, entry?.id]);

    const [mandate] = await mandates();
    expect(mandate).toMatchObject({
      walletId: wallet.id,
      venue: 'venue:hyperliquid',
      network: 'mainnet',
      sides: ['buy'],
      maxOrderNotional: '101.000000000000000000',
      maxLeverage: 20,
      crossMargin: false,
      reduceOnly: false,
    });
    const lifetime = (mandate?.expiresAt.getTime() ?? 0) - Date.now();
    expect(lifetime).toBeGreaterThan(9 * 60_000);
    expect(lifetime).toBeLessThanOrEqual(10 * 60_000);
    expect(mandate?.markets).toEqual([{ asset: BTC, venueRef: '0', maxBuyPrice: '101000', minSellPrice: null }]);
    expect(waker.woken.at(-1)).toEqual({ tenantId: tenant, walletId: wallet.id });
    expect(await auditActions()).toContain('agents.trading.order');
    const told = (await dueAlerts(t.database.db, 100)).filter((a) => a.chatId === chatId);
    expect(told.map((a) => a.data)).toContainEqual({
      wallet: 'Perps',
      venue: 'Hyperliquid',
      market: 'BTC',
      side: 'buy',
      size: '0.001',
      notional: '101',
    });

    const list = await alice.client.get(`${hyperliquid()}/orders`);
    expectStatus(list, 200);
    expect((list.body as TradeOrdersResponse).orders.map((o) => o.id).sort((a, b) => a.localeCompare(b))).toEqual(
      orders.map((o) => o.id).sort((a, b) => a.localeCompare(b)),
    );
  });

  it('writes a post-only limit sell at a valid price, even when the engine cannot be woken', async () => {
    waker.down = true;
    const [order] = await placed({
      market: BTC,
      side: 'sell',
      size: '0.002',
      type: 'limit',
      price: '104321.7',
      postOnly: true,
      leverage: 2,
    });
    // Whole prices are always valid on Hyperliquid, whatever the significant figures.
    expect(order).toMatchObject({ type: 'limit', price: '104322', postOnly: true, side: 'sell', leverage: 2 });
    const latest = (await mandates()).find((m) => m.sides.includes('sell'));
    expect(latest?.markets).toEqual([{ asset: BTC, venueRef: '0', maxBuyPrice: null, minSellPrice: '104322' }]);
  });

  it('refuses orders out of the rules, without writing anything', async () => {
    const before = (await mandates()).length;
    const base = { market: BTC, side: 'buy', type: 'market', leverage: 2 };
    expect(errorCode(await place({ ...base, size: '0.01' }))).toBe('PLATFORM_LIMIT');
    const small = await place({ ...base, size: '0.00005' });
    expectStatus(small, 422);
    expect(errorCode(small)).toBe('INVALID_ORDER');
    expect(errorCode(await place({ ...base, size: '0.001', takeProfit: '90000' }))).toBe('INVALID_ORDER');
    expect(errorCode(await place({ ...base, size: '0.001', type: 'limit' }))).toBe('INVALID_INPUT');
    expect(errorCode(await place({ ...base, size: '1', market: 'venue:hyperliquid/perp:QUIET' }))).toBe(
      'INVALID_ORDER',
    );
    expect(errorCode(await place({ ...base, size: '1', market: 'venue:hyperliquid/perp:NOPE' }))).toBe('NOT_FOUND');
    expect(await mandates()).toHaveLength(before);
  });

  it('cancels an order and its stops without a passkey check, once', async () => {
    const [entry, ...exits] = await placed({
      market: BTC,
      side: 'buy',
      size: '0.0005',
      type: 'limit',
      price: '90000',
      leverage: 2,
      stopLoss: '85000',
    });
    const later = await loginWithPasskey(t.app, alice.authenticator);
    const cancel = `${hyperliquid()}/orders/${entry?.id ?? ''}/cancel`;
    expectStatus(await later.post(cancel, {}), 200);
    const orders = ((await alice.client.get(`${hyperliquid()}/orders`)).body as TradeOrdersResponse).orders;
    const asked = orders.filter((o) => o.cancelRequested).map((o) => o.id);
    expect(asked).toEqual(expect.arrayContaining([entry?.id, ...exits.map((e) => e.id)]));
    expect(errorCode(await later.post(cancel, {}))).toBe('NOT_FOUND');
    expect(errorCode(await stranger.post(cancel, {}))).toBe('NOT_FOUND');
    expect(await auditActions()).toContain('agents.trading.cancel');
  });

  it('closes a position with a reduce-only market order, also while paused, with no mandate', async () => {
    expectStatus(await alice.client.post(`${agents()}/wallets/${wallet.id}/pause`, {}), 200);
    const order = { market: BTC, side: 'buy', size: '0.001', type: 'market', leverage: 2 };
    expect(errorCode(await place(order))).toBe('WALLET_PAUSED');
    const before = (await mandates()).length;
    const later = await loginWithPasskey(t.app, alice.authenticator);
    const response = await later.post(`${hyperliquid()}/positions/close`, { market: BTC });
    expectStatus(response, 201);
    expect((response.body as PlacedOrderResponse).orders).toEqual([
      expect.objectContaining({ side: 'sell', size: '0.002', type: 'market', price: '99000', reduceOnly: true }),
    ]);
    expect(await mandates()).toHaveLength(before);
    expect(
      errorCode(await later.post(`${hyperliquid()}/positions/close`, { market: 'venue:hyperliquid/perp:ETH' })),
    ).toBe('NOT_FOUND');
    expect(await auditActions()).toContain('agents.trading.close');
    expectStatus(await alice.client.post(`${agents()}/wallets/${wallet.id}/resume`, {}), 200);
  });
});
