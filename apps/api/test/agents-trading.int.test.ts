import type {
  AgentsStatusResponse,
  CreatedManagedWalletResponse,
  CreateInviteResponse,
  FlattenAllResponse,
  FlattenResponse,
  LiquidationGuardResponse,
  ManagedWalletView,
  PlacedOrderResponse,
  TradeHistoryResponse,
  TradeOrdersResponse,
  TradeOrderView,
  VenueCandlesResponse,
  VenueMarketsResponse,
} from '@defigents/api-contract';
import {
  alertDelivered,
  createTelegramLinkCode,
  dueAlerts,
  linkTelegramChat,
  schema,
  withTenant,
  withUser,
} from '@defigents/db';
import { eq, inArray } from 'drizzle-orm';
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
        closeOnly: null,
        mark: '100000',
      },
      expect.objectContaining({ symbol: 'QUIET', maxLeverage: 3, mark: null }),
    ]);
    expect(errorCode(await stranger.get(`${hyperliquid()}/markets`))).toBe('NOT_FOUND');
  });

  it("reads a listed market's candles for the ticket's chart, shared for half a minute (3-10c)", async () => {
    const url = `${hyperliquid()}/candles?market=${encodeURIComponent(BTC)}&range=1d`;
    const before = venue.candleReads.length;
    const response = await alice.client.get(url);
    expectStatus(response, 200);
    const body = response.body as VenueCandlesResponse;
    expect(body.market).toBe(BTC);
    expect(body.range).toBe('1d');
    expect(body.candles).toHaveLength(2);
    expect(body.candles[0]).toMatchObject({ open: '99000', high: '100500', low: '98800', close: '100000' });
    const read = venue.candleReads.at(-1);
    expect(read).toMatchObject({ venue: 'venue:hyperliquid', network: 'mainnet', market: BTC, interval: '15m' });
    expect((read?.to ?? 0) - (read?.from ?? 0)).toBe(86_400_000);
    expect((read?.to ?? 1) % 900_000).toBe(0);
    expectStatus(await alice.client.get(url), 200);
    expect(venue.candleReads).toHaveLength(before + 1);
    expectStatus(await alice.client.get(url.replace('range=1d', 'range=1m')), 200);
    expect(venue.candleReads.at(-1)?.interval).toBe('4h');
    const unknown = await alice.client.get(
      `${hyperliquid()}/candles?market=${encodeURIComponent('venue:hyperliquid/perp:NOPE')}&range=1d`,
    );
    expect(errorCode(unknown)).toBe('NOT_FOUND');
    expectStatus(await alice.client.get(url.replace('range=1d', 'range=5y')), 400);
    expect(errorCode(await stranger.get(url))).toBe('NOT_FOUND');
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
      takeProfits: [{ price: '110000', percent: 100 }],
      stopLosses: [{ price: '95000', percent: 100 }],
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
      limitPrice: null,
      leverage: 20,
      moved: false,
      exits: [
        { what: 'take-profit', size: '0.001', how: 'at 110000' },
        { what: 'stop', size: '0.001', how: 'at 95000' },
      ],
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
    const latest = (await mandates()).find((m) => m.sides?.includes('sell'));
    expect(latest?.markets).toEqual([{ asset: BTC, venueRef: '0', maxBuyPrice: null, minSellPrice: '104322' }]);
  });

  it('refuses orders out of the rules, without writing anything', async () => {
    const before = (await mandates()).length;
    const base = { market: BTC, side: 'buy', type: 'market', leverage: 2 };
    expect(errorCode(await place({ ...base, size: '0.01' }))).toBe('PLATFORM_LIMIT');
    const small = await place({ ...base, size: '0.00005' });
    expectStatus(small, 422);
    expect(errorCode(small)).toBe('INVALID_ORDER');
    expect(errorCode(await place({ ...base, size: '0.001', takeProfits: [{ price: '90000', percent: 100 }] }))).toBe(
      'INVALID_ORDER',
    );
    const past = new Date(Date.now() - 60_000).toISOString();
    expect(errorCode(await place({ ...base, size: '0.001', closeAt: past }))).toBe('INVALID_ORDER');
    expect(errorCode(await place({ ...base, size: '0.001', trailing: { unit: 'bps', value: 5 } }))).toBe(
      'INVALID_INPUT',
    );
    expect(errorCode(await place({ ...base, size: '0.001', type: 'limit' }))).toBe('INVALID_INPUT');
    // The name an older page used: refused, not placed without its stop.
    expect(errorCode(await place({ ...base, size: '0.001', stopLoss: '95000' }))).toBe('INVALID_INPUT');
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
      stopLosses: [{ price: '85000', percent: 100 }],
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
    const half = await later.post(`${hyperliquid()}/positions/close`, { market: BTC, percent: 50 });
    expectStatus(half, 201);
    expect((half.body as PlacedOrderResponse).orders).toEqual([
      expect.objectContaining({ side: 'sell', size: '0.001', type: 'market', reduceOnly: true }),
    ]);
    // At a price instead: a limit that waits, and can only close.
    const waiting = await later.post(`${hyperliquid()}/positions/close`, { market: BTC, percent: 50, price: '105000' });
    expectStatus(waiting, 201);
    expect((waiting.body as PlacedOrderResponse).orders).toEqual([
      expect.objectContaining({ side: 'sell', size: '0.001', type: 'limit', price: '105000', reduceOnly: true }),
    ]);
    const close = (percent: number) => later.post(`${hyperliquid()}/positions/close`, { market: BTC, percent });
    expect(errorCode(await close(1))).toBe('INVALID_ORDER');
    expect(errorCode(await close(101))).toBe('INVALID_INPUT');
    expect(await mandates()).toHaveLength(before);
    expect(
      errorCode(await later.post(`${hyperliquid()}/positions/close`, { market: 'venue:hyperliquid/perp:ETH' })),
    ).toBe('NOT_FOUND');
    expect(await auditActions()).toContain('agents.trading.close');
    expectStatus(await alice.client.post(`${agents()}/wallets/${wallet.id}/resume`, {}), 200);
  });
});

describe('exits the engine keeps (Agents 3-7a)', () => {
  async function rows(): Promise<(typeof schema.tradeOrders.$inferSelect)[]> {
    return withTenant(t.database.db, { tenantId: tenant }, (tx) => tx.select().from(schema.tradeOrders));
  }

  it('writes take profit steps and managed exits that wait for the entry, outside its mandate', async () => {
    const closeAt = new Date(Date.now() + 3_600_000).toISOString();
    const [entry, ...exits] = await placed({
      market: BTC,
      side: 'buy',
      size: '0.002',
      type: 'market',
      leverage: 5,
      takeProfits: [
        { price: '105000', percent: 50 },
        { price: '110000', percent: 50 },
      ],
      stopLosses: [{ price: '95000', percent: 100 }],
      trailing: { unit: 'bps', value: 150, activationPrice: '102000' },
      breakevenAfterBps: 100,
      closeAt,
    });
    expect(exits.map((e) => [e.type, e.size, e.parentId, e.managedBy, e.price === null])).toEqual([
      ['take-profit', '0.001', null, entry?.id, false],
      ['take-profit', '0.001', null, entry?.id, false],
      ['stop', '0.002', entry?.id, null, false],
      ['trailing', '0.002', null, entry?.id, true],
      ['breakeven', '0.002', null, entry?.id, true],
      ['time-exit', '0.002', null, entry?.id, true],
    ]);
    expect(exits[3]?.trailing).toEqual({ unit: 'bps', value: '150', activationPrice: '102000' });
    expect(exits[4]?.breakevenAfterBps).toBe(100);
    expect(exits[5]?.closeAt).toBe(closeAt);

    const stored = new Map((await rows()).map((r) => [r.id, r]));
    expect(stored.get(entry?.id ?? '')?.mandateId).not.toBeNull();
    expect(stored.get(exits[2]?.id ?? '')?.mandateId).not.toBeNull();
    expect(exits.filter((e) => e.parentId === null).map((e) => stored.get(e.id)?.mandateId)).toEqual([
      null,
      null,
      null,
      null,
      null,
    ]);
    expect(exits.slice(3).map((e) => stored.get(e.id)?.execution)).toEqual(['synthetic', 'synthetic', 'synthetic']);

    // Cancelling the entry takes everything that waits for it.
    expectStatus(await alice.client.post(`${hyperliquid()}/orders/${entry?.id ?? ''}/cancel`, {}), 200);
    const after = await rows();
    expect(exits.every((e) => after.find((r) => r.id === e.id)?.cancelRequestedAt !== null)).toBe(true);
  });

  it('protects an open position without a passkey check, also while paused', async () => {
    expectStatus(await alice.client.post(`${agents()}/wallets/${wallet.id}/pause`, {}), 200);
    const later = await loginWithPasskey(t.app, alice.authenticator);
    const protect = (body: Record<string, unknown>) =>
      later.post(`${hyperliquid()}/positions/protect`, { market: BTC, ...body });
    const response = await protect({
      stopLosses: [{ price: '95000', percent: 100 }],
      trailing: { unit: 'price', value: '1500' },
    });
    expectStatus(response, 201);
    expect(
      (response.body as PlacedOrderResponse).orders.map((o) => [o.type, o.side, o.size, o.parentId, o.managedBy]),
    ).toEqual([
      ['stop', 'sell', '0.002', null, null],
      ['trailing', 'sell', '0.002', null, null],
    ]);
    expect(errorCode(await protect({}))).toBe('INVALID_ORDER');
    expect(errorCode(await protect({ stopLosses: [{ price: '101000', percent: 100 }] }))).toBe('INVALID_ORDER');
    expect(
      errorCode(await protect({ market: 'venue:hyperliquid/perp:ETH', stopLosses: [{ price: '1', percent: 100 }] })),
    ).toBe('NOT_FOUND');
    expect(await auditActions()).toContain('agents.trading.protect');
    expectStatus(await alice.client.post(`${agents()}/wallets/${wallet.id}/resume`, {}), 200);
  });

  it('shows where the engine keeps the stop and how fast it went, not the stops it replaced', async () => {
    const [, trailing] = await placed({
      market: BTC,
      side: 'buy',
      size: '0.001',
      type: 'market',
      leverage: 2,
      trailing: { unit: 'bps', value: 100 },
    });
    const managedBy = trailing?.id ?? '';
    const t0 = new Date('2026-12-16T10:00:00Z');
    const at = (ms: number): Date => new Date(t0.getTime() + ms);
    const carrier = (id: string, status: string, triggerPrice: string) => ({
      id,
      tenantId: tenant,
      walletId: wallet.id,
      venue: 'venue:hyperliquid',
      network: 'mainnet',
      market: BTC,
      side: 'sell',
      size: '0.001',
      orderType: { kind: 'trigger', trigger: 'stop', triggerPrice, worstPrice: '90000' },
      reduceOnly: true,
      execution: 'native',
      status,
      managedBy,
      triggeredAt: at(0),
      submittedAt: at(800),
      answeredAt: at(1100),
    });
    const replaced = crypto.randomUUID();
    const current = crypto.randomUUID();
    await withTenant(t.database.db, { tenantId: tenant }, async (tx) => {
      await tx
        .insert(schema.tradeOrders)
        .values([carrier(replaced, 'cancelled', '99000'), carrier(current, 'open', '99990')]);
      await tx
        .update(schema.tradeOrders)
        .set({ engineState: { best: '101000', stop: '99990', placedAt: at(0).toISOString(), retries: 0 } })
        .where(eq(schema.tradeOrders.id, managedBy));
    });
    const orders = ((await alice.client.get(`${hyperliquid()}/orders`)).body as TradeOrdersResponse).orders;
    expect(orders.some((o) => o.id === replaced)).toBe(false);
    expect(orders.find((o) => o.id === current)).toMatchObject({ managedBy, sendMs: 300, triggerMs: 800 });
    expect(orders.find((o) => o.id === managedBy)).toMatchObject({ type: 'trailing', currentStop: '99990' });
  });
});

describe('what the members are told of orders (ADR 0055)', () => {
  /** The alerts raised since the last call, in the order they are sent. */
  async function told(): Promise<{ kind: string; data: unknown }[]> {
    const due = (await dueAlerts(t.database.db, 100)).filter((a) => a.chatId === chatId);
    for (const { id } of due) await alertDelivered(t.database.db, id, 'sent', undefined);
    return due.map(({ kind, data }) => ({ kind, data }));
  }
  const open = (id: string) =>
    withTenant(t.database.db, { tenantId: tenant }, (tx) =>
      tx.update(schema.tradeOrders).set({ status: 'open' }).where(eq(schema.tradeOrders.id, id)),
    );
  const done = async (
    path: string,
    body: Record<string, unknown>,
    status = 201,
  ): Promise<TradeOrderView | undefined> => {
    const response = await alice.client.post(`${hyperliquid()}/${path}`, body);
    expectStatus(response, status);
    return (response.body as Partial<PlacedOrderResponse> | null)?.orders?.[0];
  };
  const where = { wallet: 'Perps', venue: 'Hyperliquid', market: 'BTC' };

  it('tells an entry placed and moved, and leaves its end to the engine', async () => {
    await told();
    const [entry] = await placed({
      market: BTC,
      side: 'buy',
      size: '0.001',
      type: 'limit',
      price: '95000',
      leverage: 2,
      stopLosses: [{ price: '90000', percent: 50 }],
    });
    await open(entry?.id ?? '');
    const next = await done(`orders/${entry?.id ?? ''}/move`, { price: '96000' });
    await done(`orders/${next?.id ?? ''}/cancel`, {}, 200);
    const exits = [{ what: 'stop', size: '0.0005', how: 'at 90000' }];
    const order = { ...where, side: 'buy', size: '0.001', leverage: 2, exits };
    expect(await told()).toEqual([
      { kind: 'agents.trading.order', data: { ...order, notional: '95', limitPrice: '95000', moved: false } },
      { kind: 'agents.trading.order', data: { ...order, notional: '96', limitPrice: '96000', moved: true } },
    ]);
  });

  it('tells exits set, moved and taken off, and a close at a price, not one at the market', async () => {
    const stop = await done('positions/protect', { market: BTC, stopLosses: [{ price: '95000', percent: 50 }] });
    await open(stop?.id ?? '');
    const next = await done(`orders/${stop?.id ?? ''}/move`, { price: '97000' });
    await done(`orders/${next?.id ?? ''}/cancel`, {}, 200);
    await done('positions/close', { market: BTC, percent: 50, price: '105000' });
    await done('positions/close', { market: BTC, percent: 50 });
    const at = (stage: string, what: string, how: string) => ({
      kind: 'agents.trading.exits',
      data: { ...where, stage, exits: [{ what, size: '0.001', how }] },
    });
    expect(await told()).toEqual([
      at('added', 'stop', 'at 95000'),
      at('moved', 'stop', 'at 97000'),
      at('removed', 'stop', 'at 97000'),
      at('added', 'limit', 'at 105000'),
    ]);
  });
});

describe('waiting orders at another price (Agents 8-4d)', () => {
  type Row = typeof schema.tradeOrders.$inferSelect;
  const inTenant = <T>(work: Parameters<typeof withTenant<T>>[2]): Promise<T> =>
    withTenant(t.database.db, { tenantId: tenant }, work);
  const stored = async (id: string): Promise<Row | undefined> =>
    (await inTenant((tx) => tx.select().from(schema.tradeOrders).where(eq(schema.tradeOrders.id, id))))[0];
  /** What the engine would write once the venue has the orders. */
  const settle = (ids: readonly string[], change: Partial<Row>): Promise<unknown> =>
    inTenant((tx) =>
      tx
        .update(schema.tradeOrders)
        .set(change)
        .where(inArray(schema.tradeOrders.id, [...ids])),
    );
  const move = (id: string, price: string, client: TestClient = alice.client): Promise<ApiResponse> =>
    client.post(`${hyperliquid()}/orders/${id}/move`, { price });
  const movedTo = (response: ApiResponse): TradeOrderView[] => {
    expectStatus(response, 201);
    return (response.body as PlacedOrderResponse).orders;
  };
  const protect = async (body: Record<string, unknown>): Promise<TradeOrderView[]> =>
    movedTo(await alice.client.post(`${hyperliquid()}/positions/protect`, { market: BTC, ...body }));

  it('moves a stop without a passkey: the old one stays until the engine has the new one on', async () => {
    const [stop] = await protect({ stopLosses: [{ price: '95000', percent: 50 }] });
    const id = stop?.id ?? '';
    expect(stop).toMatchObject({ type: 'stop', size: '0.001', replaces: null });
    expect(errorCode(await move(id, '97000'))).toBe('ORDER_NOT_MOVABLE');
    await settle([id], { status: 'open' });
    const later = await loginWithPasskey(t.app, alice.authenticator);
    expect(errorCode(await move(id, '101000', later))).toBe('INVALID_ORDER');
    const [next] = movedTo(await move(id, '97000', later));
    expect(next).toMatchObject({ type: 'stop', size: '0.001', triggerPrice: '97000', replaces: id, parentId: null });
    expect((await stored(id))?.cancelRequestedAt).toBeNull();
    expect(waker.woken.at(-1)).toEqual({ tenantId: tenant, walletId: wallet.id });
    // One move at a time.
    expect(errorCode(await move(id, '96000', later))).toBe('ORDER_NOT_MOVABLE');
    expect(errorCode(await move(id, '96000', stranger))).toBe('NOT_FOUND');
    expect(errorCode(await move(crypto.randomUUID(), '96000'))).toBe('NOT_FOUND');
    expect(await auditActions()).toContain('agents.trading.move');
    await settle([id, next?.id ?? ''], { status: 'cancelled' });
    expect(errorCode(await move(id, '96000'))).toBe('ORDER_NOT_MOVABLE');
  });

  it('takes a take profit off first, and never moves an exit the engine keeps', async () => {
    const [profit, trailing] = await protect({
      takeProfits: [{ price: '110000', percent: 100 }],
      trailing: { unit: 'bps', value: 100 },
    });
    const ids = [profit?.id ?? '', trailing?.id ?? ''] as const;
    await settle(ids, { status: 'open' });
    const [next] = movedTo(await move(ids[0], '108000'));
    expect(next).toMatchObject({ type: 'take-profit', triggerPrice: '108000', replaces: ids[0] });
    expect((await stored(ids[0]))?.cancelRequestedAt).not.toBeNull();
    expect(errorCode(await move(ids[1], '99000'))).toBe('ORDER_NOT_MOVABLE');
    await settle([...ids, next?.id ?? ''], { status: 'cancelled' });
  });

  it('writes a limit entry again with its exits and a mandate of its own, after a passkey check', async () => {
    const [entry, ...exits] = await placed({
      market: BTC,
      side: 'buy',
      size: '0.001',
      type: 'limit',
      price: '95000',
      leverage: 4,
      takeProfits: [
        { price: '105000', percent: 50 },
        { price: '110000', percent: 50 },
      ],
      stopLosses: [{ price: '90000', percent: 100 }],
    });
    const id = entry?.id ?? '';
    const stop = exits.find((e) => e.type === 'stop')?.id ?? '';
    await settle([id], { status: 'open' });
    await settle([stop], { status: 'submitted' });
    // The stop goes with an entry not filled yet: it moves with it, not on its own.
    expect(errorCode(await move(stop, '91000'))).toBe('ORDER_NOT_MOVABLE');
    const later = await loginWithPasskey(t.app, alice.authenticator);
    expect(errorCode(await move(id, '96000', later))).toBe('REAUTH_REQUIRED');
    expect(errorCode(await move(id, '89000'))).toBe('INVALID_ORDER');
    expect((await stored(id))?.cancelRequestedAt).toBeNull();

    const before = (await mandates()).length;
    const [next, ...others] = movedTo(await move(id, '96000'));
    expect(next).toMatchObject({ type: 'limit', price: '96000', size: '0.001', leverage: 4, replaces: id });
    const read = (list: readonly TradeOrderView[]) =>
      list
        .map((e) => `${e.type} ${String(e.triggerPrice)} ${e.size} ${e.parentId === null ? 'waits' : 'with'}`)
        .toSorted((a, b) => a.localeCompare(b));
    expect(read(others)).toEqual(read(exits));
    expect(others.map((e) => [e.parentId ?? e.managedBy, e.replaces])).toEqual(others.map(() => [next?.id, null]));
    const mandate = (await stored(next?.id ?? ''))?.mandateId;
    expect((await mandates()).find((m) => m.id === mandate)?.markets).toEqual([
      { asset: BTC, venueRef: '0', maxBuyPrice: '96000', minSellPrice: null },
    ]);
    expect(await mandates()).toHaveLength(before + 1);
    const old = await Promise.all([id, ...exits.map((e) => e.id)].map(stored));
    expect(old.every((row) => row?.cancelRequestedAt !== null)).toBe(true);
  });
});

describe('closed positions (Agents 3-10e)', () => {
  it('rebuilds them from the fills, with the leverage chosen, the funding and how each one ended', async () => {
    const [entry, trailing] = await placed({
      market: BTC,
      side: 'sell',
      size: '0.001',
      type: 'market',
      leverage: 5,
      trailing: { unit: 'bps', value: 200 },
    });
    const stop = crypto.randomUUID();
    const t0 = new Date('2026-12-16T22:49:20Z');
    const at = (minutes: number): Date => new Date(t0.getTime() + minutes * 60_000);
    const base = { tenantId: tenant, walletId: wallet.id, venue: 'venue:hyperliquid', network: 'mainnet', market: BTC };
    const fill = (
      fillId: string,
      orderId: string | null,
      side: string,
      price: string,
      closedPnl: string,
      minutes: number,
    ) => ({
      ...base,
      fillId,
      orderId,
      venueOrderId: `v-${fillId}`,
      side,
      size: '0.001',
      price,
      fee: '0.04',
      closedPnl,
      kind: fillId === 'liq-close' ? 'liquidation' : 'trade',
      at: at(minutes),
    });
    await withTenant(t.database.db, { tenantId: tenant }, async (tx) => {
      await tx.insert(schema.tradeOrders).values({
        ...base,
        id: stop,
        side: 'buy',
        size: '0.001',
        orderType: { kind: 'trigger', trigger: 'stop', triggerPrice: '99000', worstPrice: '104000' },
        reduceOnly: true,
        execution: 'native',
        status: 'filled',
        managedBy: trailing?.id ?? null,
      });
      await tx
        .insert(schema.tradeFills)
        .values([
          fill('open', entry?.id ?? null, 'sell', '100000', '0', 0),
          fill('close', stop, 'buy', '99000', '1', 90),
          fill('liq-open', null, 'buy', '98000', '0', 120),
          fill('liq-close', null, 'sell', '90000', '-8', 180),
        ]);
      await tx.insert(schema.tradeFunding).values([
        { ...base, at: at(60), amount: '-0.01', rate: '0.0001', size: '-0.001' },
        { ...base, at: at(150), amount: '-0.02', rate: '0.0002', size: '0.001' },
      ]);
    });
    const response = await alice.client.get(`${hyperliquid()}/history`);
    expectStatus(response, 200);
    const history = response.body as TradeHistoryResponse;
    expect(history.positions).toHaveLength(2);
    expect(history.positions[0]).toMatchObject({ side: 'long', cause: 'liquidation', leverage: null, net: '-8.1' });
    expect(history.positions[1]).toMatchObject({
      side: 'short',
      size: '0.001',
      entryPrice: '100000',
      exitPrice: '99000',
      leverage: 5,
      pnl: '1',
      fees: '0.08',
      funding: '-0.01',
      net: '0.91',
      cause: 'trailing',
    });
    expect(history.totals).toMatchObject({ count: 2, wins: 1, net: '-7.19' });
    expectStatus(await stranger.get(`${hyperliquid()}/history`), 404);
  });
});

describe('emergencies (Agents 3-7b)', () => {
  async function endFlattens(): Promise<void> {
    await withTenant(t.database.db, { tenantId: tenant }, (tx) =>
      tx
        .update(schema.tradeFlattens)
        .set({ status: 'done', finishedAt: new Date() })
        .where(eq(schema.tradeFlattens.status, 'open')),
    );
  }

  it('flattens one wallet without a passkey check, also while paused, one flatten at a time', async () => {
    expectStatus(await alice.client.post(`${agents()}/wallets/${wallet.id}/pause`, {}), 200);
    const later = await loginWithPasskey(t.app, alice.authenticator);
    waker.woken.length = 0;
    const first = await later.post(`${hyperliquid()}/flatten`, {});
    expectStatus(first, 201);
    const { flatten } = first.body as FlattenResponse;
    expect(flatten).toMatchObject({ scope: 'wallet', status: 'open', closes: 0, positions: 0, finishedAt: null });
    expect(waker.woken).toEqual([{ tenantId: tenant, walletId: wallet.id }]);
    const again = (await later.post(`${hyperliquid()}/flatten`, {})).body as FlattenResponse;
    expect(again.flatten.id).toBe(flatten.id);
    expect(errorCode(await stranger.post(`${hyperliquid()}/flatten`, {}))).toBe('NOT_FOUND');
    expect(await auditActions()).toContain('agents.trading.flatten');

    // The page sees it; nothing new opens until it is flat. The wallet's own pause is the user's.
    const orders = (await alice.client.get(`${hyperliquid()}/orders`)).body as TradeOrdersResponse;
    expect(orders.flatten).toMatchObject({ id: flatten.id, status: 'open' });
    expectStatus(await alice.client.post(`${agents()}/wallets/${wallet.id}/resume`, {}), 200);
    const order = { market: BTC, side: 'buy', size: '0.001', type: 'market', leverage: 2 };
    expect(errorCode(await place(order))).toBe('FLATTEN_IN_PROGRESS');
    await endFlattens();
    const ended = (await alice.client.get(`${hyperliquid()}/orders`)).body as TradeOrdersResponse;
    expect(ended.flatten).toMatchObject({ id: flatten.id, status: 'done' });
    expectStatus(await place(order), 201);
  });

  it('flattens everything with Flatten all, which also pauses Agents', async () => {
    const later = await loginWithPasskey(t.app, alice.authenticator);
    const response = await later.post(`${agents()}/flatten`, {});
    expectStatus(response, 200);
    expect(response.body as FlattenAllResponse).toEqual({ wallets: 1 });
    const status = (await alice.client.get(agents())).body as AgentsStatusResponse;
    expect(status.pausedAt).not.toBeNull();
    const open = await withTenant(t.database.db, { tenantId: tenant }, (tx) =>
      tx.select().from(schema.tradeFlattens).where(eq(schema.tradeFlattens.status, 'open')),
    );
    // On every venue the wallet has an account on.
    expect(open.map((f) => [f.walletId, f.scope])).toEqual([
      [wallet.id, 'all'],
      [wallet.id, 'all'],
      [wallet.id, 'all'],
    ]);
    expect(open.map((f) => f.venue).sort((a, b) => a.localeCompare(b))).toEqual([
      'venue:hyperliquid',
      'venue:imperial',
      'venue:pacifica',
    ]);
    expect(await auditActions()).toEqual(expect.arrayContaining(['agents.paused', 'agents.flatten-all']));
    expect(errorCode(await stranger.post(`${agents()}/flatten`, {}))).toBe('NOT_FOUND');
    await endFlattens();
    expectStatus(await alice.client.post(`${agents()}/resume`, {}), 200);
  });

  it('keeps the liquidation guard on by default, and asks a passkey only to protect less', async () => {
    const guard = `${hyperliquid()}/guard`;
    expect((await alice.client.get(guard)).body as LiquidationGuardResponse).toEqual({
      enabled: true,
      alertBps: 1000,
      reduceBps: 500,
      reducePercent: 25,
      defaults: true,
    });
    const later = await loginWithPasskey(t.app, alice.authenticator);
    const tighter = { enabled: true, alertBps: 1500, reduceBps: 700, reducePercent: 50 };
    const saved = await later.put(guard, tighter);
    expectStatus(saved, 200);
    expect(saved.body).toEqual({ ...tighter, defaults: false });
    expect(errorCode(await later.put(guard, { ...tighter, enabled: false }))).toBe('REAUTH_REQUIRED');
    expect(errorCode(await later.put(guard, { ...tighter, reduceBps: 1500 }))).toBe('INVALID_GUARD');
    expectStatus(await alice.client.put(guard, { ...tighter, enabled: false }), 200);
    expect(((await alice.client.get(guard)).body as LiquidationGuardResponse).enabled).toBe(false);
    expect(errorCode(await stranger.get(guard))).toBe('NOT_FOUND');
    expect(await auditActions()).toContain('agents.trading.guard-changed');
  });
});

describe('manual trading on Pacifica (Agents 8-4)', () => {
  const SOL = 'venue:pacifica/perp:SOL';
  const pacifica = (): string => `${agents()}/wallets/${wallet.id}/venues/pacifica`;
  const order = { market: SOL, side: 'buy', size: '0.15', type: 'market', leverage: 3 };

  beforeAll(async () => {
    expectStatus(await alice.client.post(`${pacifica()}/trading`, {}), 200);
  });

  it('lists its markets, with the cap of the platform and those that are only closed', async () => {
    const response = await alice.client.get(`${pacifica()}/markets`);
    expectStatus(response, 200);
    const markets = response.body as VenueMarketsResponse;
    expect(markets).toMatchObject({ venue: 'venue:pacifica', maxOrderNotional: '500', maxLeverage: 20 });
    expect(markets.markets.map((m) => [m.symbol, m.closeOnly])).toEqual([
      ['SOL', null],
      ['NVDA', 'Only coins are traded on Pacifica from here'],
    ]);
  });

  it('writes an order with its exits for the engine, at the account there', async () => {
    const response = await alice.client.post(`${pacifica()}/orders`, {
      ...order,
      takeProfits: [{ price: '110', percent: 100 }],
      stopLosses: [{ price: '95', percent: 100 }],
    });
    expectStatus(response, 201);
    const [entry, ...exits] = (response.body as PlacedOrderResponse).orders;
    expect(entry).toMatchObject({ market: SOL, side: 'buy', size: '0.15', price: '101', leverage: 3 });
    expect(exits.map((e) => [e.type, e.triggerPrice, e.parentId])).toEqual([
      ['take-profit', '110', entry?.id],
      ['stop', '95', entry?.id],
    ]);
    expect((await mandates()).find((m) => m.venue === 'venue:pacifica')).toMatchObject({
      markets: [{ asset: SOL, venueRef: 'SOL', maxBuyPrice: '101', minSellPrice: null }],
      maxLeverage: 3,
      crossMargin: false,
    });
    const listed = async (at: string) => ((await alice.client.get(`${at}/orders`)).body as TradeOrdersResponse).orders;
    expect((await listed(pacifica())).map((o) => o.market)).toEqual([SOL, SOL, SOL]);
    expect((await listed(hyperliquid())).some((o) => o.market === SOL)).toBe(false);
    expect(waker.woken.at(-1)).toEqual({ tenantId: tenant, walletId: wallet.id });
  });

  it('refuses more than the cap of the platform, and to open where a market is only closed', async () => {
    const large = await alice.client.post(`${pacifica()}/orders`, { ...order, size: '6' });
    expect(errorCode(large)).toBe('PLATFORM_LIMIT');
    expect(JSON.stringify(large.body)).toContain('at most 500 USDC');
    const stock = await alice.client.post(`${pacifica()}/orders`, {
      ...order,
      market: 'venue:pacifica/perp:NVDA',
      size: '0.07',
    });
    expect(errorCode(stock)).toBe('INVALID_ORDER');
    expect(JSON.stringify(stock.body)).toContain('Only coins are traded on Pacifica');
  });

  it('closes and protects a position, also on a market that is only closed', async () => {
    const before = venue.positions;
    const held = {
      side: 'long',
      entryPrice: '190',
      unrealizedPnl: '1',
      leverage: '3',
      liquidationPrice: null,
    } as const;
    venue.positions = [{ ...held, asset: 'venue:pacifica/perp:NVDA', size: '0.2', value: '40' }];
    const market = 'venue:pacifica/perp:NVDA';
    const stop = await alice.client.post(`${pacifica()}/positions/protect`, {
      market,
      stopLosses: [{ price: '180', percent: 100 }],
    });
    expectStatus(stop, 201);
    const closing = await alice.client.post(`${pacifica()}/positions/close`, { market });
    expectStatus(closing, 201);
    expect((closing.body as PlacedOrderResponse).orders).toMatchObject([
      { market, side: 'sell', size: '0.2', type: 'market', price: '198', reduceOnly: true },
    ]);
    venue.positions = before;
  });

  it("draws the chart from the venue's own candles", async () => {
    const url = `${pacifica()}/candles?market=${encodeURIComponent(SOL)}&range=1w`;
    expectStatus(await alice.client.get(url), 200);
    expect(venue.candleReads.at(-1)).toMatchObject({ venue: 'venue:pacifica', market: SOL, interval: '1h' });
  });
});

describe('manual trading on Imperial (Agents 9-4)', () => {
  const ZEC = 'venue:imperial/perp:ZEC';
  const imperial = (): string => `${agents()}/wallets/${wallet.id}/venues/imperial`;
  const order = { market: ZEC, side: 'buy', size: '0.024', type: 'limit', price: '790', leverage: 3 };
  const send = (body: Record<string, unknown>): Promise<ApiResponse> => alice.client.post(`${imperial()}/orders`, body);
  const reasonOf = (response: ApiResponse): string => (response.body as { error: { message: string } }).error.message;

  beforeAll(async () => {
    // Its key is registered on the chain: here, as if it had been.
    const ref = { tenantId: tenant, walletId: wallet.id, venue: 'venue:imperial', network: 'mainnet' } as const;
    await signer.confirmVenueAgent(ref, (await signer.approveVenueAgent(ref)).agentAddress);
  });

  it('takes orders up to the cap of the platform, and none under 15 USDC', async () => {
    const markets = (await alice.client.get(`${imperial()}/markets`)).body as VenueMarketsResponse;
    expect(markets).toMatchObject({ venue: 'venue:imperial', maxOrderNotional: '500' });
    expect(errorCode(await send({ ...order, size: '0.7' }))).toBe('PLATFORM_LIMIT');
    expect(errorCode(await send({ ...order, size: '0.01' }))).toBe('INVALID_ORDER');
  });

  it('adds to a position, closes and protects a part of it, and opens none against it', async () => {
    const against = { ...order, side: 'sell', price: '810' };
    expect(reasonOf(await send({ ...order, postOnly: true }))).toContain('no post-only');
    const half = [{ price: '1000', percent: 80 }];
    const placedOne = await send({ ...order, takeProfits: half, stopLosses: [{ price: '700', percent: 100 }] });
    expectStatus(placedOne, 201);
    expect(reasonOf(await send(against))).toContain('would open a second position on ZEC');
    const second = await send(order);
    expectStatus(second, 201);
    for (const response of [placedOne, second]) {
      const [entry] = (response.body as PlacedOrderResponse).orders;
      expectStatus(await alice.client.post(`${imperial()}/orders/${entry?.id ?? ''}/cancel`, {}), 200);
    }

    const before = venue.positions;
    const held = {
      side: 'long',
      entryPrice: '790',
      unrealizedPnl: '1',
      leverage: '3',
      liquidationPrice: null,
    } as const;
    venue.positions = [{ ...held, asset: ZEC, size: '0.1', value: '79' }];
    expect(reasonOf(await send(against))).toContain('would open a second position on ZEC');
    const close = (body: object) => alice.client.post(`${imperial()}/positions/close`, { market: ZEC, ...body });
    expect(reasonOf(await close({ price: '900' }))).toContain('no closing limit');
    const sizes = (response: ApiResponse): string[] => {
      expectStatus(response, 201);
      return (response.body as PlacedOrderResponse).orders.map((o) => o.size);
    };
    expect(sizes(await close({ percent: 50 }))).toEqual(['0.05']);
    const stops = [{ price: '700', percent: 50 }];
    const protect = alice.client.post(`${imperial()}/positions/protect`, { market: ZEC, stopLosses: stops });
    expect(sizes(await protect)).toEqual(['0.05']);
    venue.positions = before;
  });
});
