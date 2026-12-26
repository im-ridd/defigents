import { randomUUID } from 'node:crypto';
import {
  HYPERLIQUID,
  NEVER_ARRIVED,
  type FillKind,
  type Order,
  type OrderSide,
  type VenueFillRecord,
  type VenuePositionRecord,
} from '@defigents/core';
import { createDatabase, schema, withTenant, type DatabaseHandle } from '@defigents/db';
import { telegramMember, type TelegramMember } from '@defigents/db/testing/telegram';
import { beforeAll, afterAll, beforeEach, describe, expect, inject, it } from 'vitest';
import { PostgresEngineStore } from '../src/postgres-store.ts';
import type { ReconcileWrite, VenueScope, WalletRef } from '../src/store.ts';
import { BTC, d } from './fakes.ts';

const SCOPE: VenueScope = { venue: HYPERLIQUID, network: 'mainnet' };
const MARKET = { kind: 'market', worstPrice: '101000' };
const LIMIT = { kind: 'limit', price: '99000', timeInForce: 'gtc' };
const STOP = { kind: 'trigger', trigger: 'stop', triggerPrice: '95000', worstPrice: '94000' };
/** Every fill comes a second after the one before. */
let clock = Date.now() - 3600_000;

let handle: DatabaseHandle;
let store: PostgresEngineStore;
let ref: WalletRef;
let member: TelegramMember;

type OrderValues = Partial<typeof schema.tradeOrders.$inferInsert>;

async function insertOrder(extra: OrderValues = {}): Promise<string> {
  const id = randomUUID();
  await withTenant(handle.db, ref, (tx) =>
    tx.insert(schema.tradeOrders).values({
      id,
      tenantId: ref.tenantId,
      walletId: ref.walletId,
      venue: SCOPE.venue,
      network: SCOPE.network,
      market: BTC,
      side: 'buy',
      size: '0.002',
      orderType: MARKET,
      execution: 'native',
      status: 'open',
      ...extra,
    }),
  );
  return id;
}

const exitOrder = (extra: OrderValues = {}): Promise<string> =>
  insertOrder({ side: 'sell', reduceOnly: true, orderType: STOP, ...extra });

async function orderNow(id: string, change: Partial<Order> = {}): Promise<Order> {
  const [stored] = await store.ordersByIds(ref, [id]);
  if (stored === undefined) throw new Error('order not read');
  return { ...stored.order, updatedAt: new Date(), ...change };
}

interface FillOptions {
  readonly closedPnl?: string;
  readonly kind?: FillKind;
}

function trade(side: OrderSide, size: string, price: string, { closedPnl, kind }: FillOptions = {}): VenueFillRecord {
  clock += 1000;
  return {
    id: randomUUID(),
    market: BTC,
    side,
    size: d(size),
    price: d(price),
    fee: d('0.05'),
    at: new Date(clock),
    orderId: undefined,
    venueOrderId: '1',
    kind: kind ?? 'trade',
    closedPnl: d(closedPnl ?? '0'),
  };
}

const held = (size: string): VenuePositionRecord => ({
  market: BTC,
  size: d(size),
  entryPrice: d('100000'),
  liquidationPrice: null,
  leverage: 5,
});

async function reconciled(write: Partial<ReconcileWrite>): Promise<void> {
  await store.saveReconciliation(ref, SCOPE, {
    orders: [],
    fills: [],
    positions: [],
    funding: [],
    events: [],
    ...write,
  });
}

/** A long of 0.002 BTC opened at the market, already told. */
async function openLong(): Promise<void> {
  const id = await insertOrder();
  await reconciled({
    orders: [await orderNow(id, { status: 'filled', filled: d('0.002') })],
    fills: [{ fill: trade('buy', '0.002', '100000'), orderId: id }],
    positions: [held('0.002')],
  });
  await member.told();
}

beforeAll(() => {
  handle = createDatabase({ connectionString: inject('appUrl') });
  store = new PostgresEngineStore(handle.db);
});

afterAll(async () => {
  await handle.close();
});

// A wallet and a workspace per test: each starts without trades.
beforeEach(async () => {
  const tenantId = randomUUID();
  const walletId = await withTenant(handle.db, { tenantId }, async (tx) => {
    await tx.insert(schema.tenants).values({ id: tenantId, name: 'news test' });
    const [row] = await tx
      .insert(schema.managedWallets)
      .values({
        tenantId,
        name: 'Perp',
        goal: 'trading',
        origin: 'created',
        state: 'active',
        evmAddress: `0x${randomUUID().replaceAll('-', '').padEnd(40, '0')}`,
        confirmedAt: new Date(),
      })
      .returning({ id: schema.managedWallets.id });
    if (!row) throw new Error('wallet not inserted');
    return row.id;
  });
  ref = { tenantId, walletId };
  member = await telegramMember(handle.db, tenantId);
});

describe('what the trades did to a position', () => {
  it('tells an order at the market once it is over, with all its trades, and only once', async () => {
    const id = await insertOrder({ leverage: 5 });
    const write = {
      orders: [await orderNow(id, { status: 'filled', filled: d('0.002') })],
      fills: [
        { fill: trade('buy', '0.0015', '100000'), orderId: id },
        { fill: trade('buy', '0.0005', '100004'), orderId: id },
      ],
      positions: [held('0.002')],
    };
    await reconciled(write);
    await reconciled(write);
    expect(await member.told()).toEqual([
      {
        kind: 'agents.trading.position',
        data: {
          change: 'opened',
          side: 'long',
          wallet: 'Perp',
          venue: 'Hyperliquid',
          market: 'BTC',
          size: '0.002',
          price: '100001',
          left: '0.002',
          net: null,
          leverage: 5,
          cause: 'market',
          bot: null,
          filling: null,
        },
      },
    ]);
  });

  it('tells a resting order at its first trade and when it is over, not in between', async () => {
    const id = await insertOrder({ orderType: LIMIT });
    const part = async (filled: string, status: Order['status']) => {
      await reconciled({
        orders: [await orderNow(id, { status, filled: d(filled) })],
        fills: [{ fill: trade('buy', '0.0005', '99000'), orderId: id }],
        positions: [held(filled)],
      });
      return member.told();
    };
    const [first, ...rest] = await part('0.0005', 'partially_filled');
    expect(rest).toEqual([]);
    expect(first?.data).toMatchObject({
      change: 'opened',
      cause: 'limit',
      size: '0.0005',
      filling: { filled: '0.0005', size: '0.002' },
    });
    expect(await part('0.001', 'partially_filled')).toEqual([]);
    expect(await part('0.0015', 'partially_filled')).toEqual([]);
    const [last] = await part('0.002', 'filled');
    expect(last?.data).toMatchObject({ change: 'opened', size: '0.002', left: '0.002', filling: null });
  });

  it('tells a stop that closed the position with the result of the whole of it', async () => {
    await openLong();
    const stop = await exitOrder();
    await reconciled({
      orders: [await orderNow(stop, { status: 'filled', filled: d('0.002') })],
      fills: [{ fill: trade('sell', '0.002', '95000', { closedPnl: '-10' }), orderId: stop }],
      funding: [{ market: BTC, at: new Date(clock - 500), amount: d('-0.01'), rate: d('0.0000125'), size: d('0.002') }],
    });
    const [closed] = await member.told();
    expect(closed?.data).toMatchObject({ change: 'closed', side: 'long', cause: 'stop', left: '0', net: '-10.11' });
  });

  it('names the exit the engine kept, and the bot the order was of', async () => {
    const botId = randomUUID();
    await withTenant(handle.db, ref, (tx) =>
      tx.insert(schema.bots).values({
        id: botId,
        tenantId: ref.tenantId,
        walletId: ref.walletId,
        strategy: 'trend-following',
        version: 1,
        market: BTC,
        params: {},
        mode: 'live',
        status: 'running',
      }),
    );
    await openLong();
    const trailing = await exitOrder({
      execution: 'synthetic',
      origin: 'bot',
      botId,
      orderType: { kind: 'trailing', distance: { unit: 'bps', value: 100 }, activationPrice: null },
    });
    const carrier = await exitOrder({ managedBy: trailing, origin: 'bot', botId });
    await reconciled({
      orders: [await orderNow(carrier, { status: 'filled', filled: d('0.002') })],
      fills: [{ fill: trade('sell', '0.002', '105000', { closedPnl: '10' }), orderId: carrier }],
    });
    const [closed] = await member.told();
    expect(closed?.data).toMatchObject({ change: 'closed', cause: 'trailing', bot: 'Trend following v1' });
  });

  it('tells what the venue closed by itself, not the trades of someone else', async () => {
    await openLong();
    await reconciled({
      fills: [
        { fill: trade('sell', '0.001', '90000', { closedPnl: '-10', kind: 'liquidation' }), orderId: null },
        { fill: trade('sell', '0.001', '90000', { closedPnl: '-10', kind: 'liquidation' }), orderId: null },
      ],
    });
    const told = await member.told();
    expect(told).toHaveLength(1);
    expect(told[0]?.data).toMatchObject({ change: 'closed', cause: 'liquidation', size: '0.002' });

    await reconciled({ fills: [{ fill: trade('buy', '0.001', '90000'), orderId: null }], positions: [held('0.001')] });
    expect(await member.told()).toEqual([]);
  });

  it('sends the close before what was opened after it', async () => {
    await openLong();
    const close = await insertOrder({ side: 'sell', reduceOnly: true });
    const short = await insertOrder({ side: 'sell', size: '0.001' });
    const closing = trade('sell', '0.002', '101000', { closedPnl: '2' });
    const opening = trade('sell', '0.001', '101000');
    await reconciled({
      orders: [
        await orderNow(short, { status: 'filled', filled: d('0.001') }),
        await orderNow(close, { status: 'filled', filled: d('0.002') }),
      ],
      fills: [
        { fill: opening, orderId: short },
        { fill: closing, orderId: close },
      ],
      positions: [held('-0.001')],
    });
    const told = await member.told();
    expect(told.map((a) => a.data)).toMatchObject([
      { change: 'closed', side: 'long' },
      { change: 'opened', side: 'short' },
    ]);
  });
});

describe('orders that ended without filling', () => {
  const ended = async (id: string, status: Order['status'], reason: string | null = null) => {
    await store.saveOrders(ref, [await orderNow(id, { status, reason })]);
    return member.told();
  };

  it('tells an entry refused, once and with the reason, and not its exits', async () => {
    const entry = await insertOrder({ status: 'submitted' });
    const stop = await exitOrder({ parentId: entry, status: 'submitted' });
    const refused = [entry, stop].map((id) => orderNow(id, { status: 'rejected', reason: 'not enough margin' }));
    await store.saveOrders(ref, await Promise.all(refused));
    await store.saveOrders(ref, await Promise.all(refused));
    expect(await member.told()).toEqual([
      {
        kind: 'agents.trading.ended',
        data: {
          outcome: 'rejected',
          what: 'market',
          closes: false,
          wallet: 'Perp',
          venue: 'Hyperliquid',
          market: 'BTC',
          side: 'buy',
          size: '0.002',
          filled: '0',
          reason: 'not enough margin',
          bot: null,
        },
      },
    ]);
  });

  it('tells a stop refused right after its entry, before its position is read', async () => {
    const entry = await insertOrder({ updatedAt: new Date() });
    const stop = await exitOrder({ parentId: entry });
    const [told] = await ended(stop, 'rejected', 'price too far');
    expect(told?.data).toMatchObject({ what: 'stop', closes: true, reason: 'price too far' });
  });

  it('tells an entry taken off, but not one moved to another price', async () => {
    const limit = await insertOrder({ orderType: LIMIT, cancelRequestedAt: new Date() });
    expect(await ended(limit, 'cancelled')).toMatchObject([{ data: { outcome: 'cancelled', what: 'limit' } }]);
    const old = await insertOrder({ orderType: LIMIT, cancelRequestedAt: new Date() });
    await insertOrder({ orderType: LIMIT, replaces: old, status: 'pending' });
    expect(await ended(old, 'cancelled')).toEqual([]);
  });

  it('tells an exit the venue took off while the position is held, not one that ended with it', async () => {
    await openLong();
    const stop = await exitOrder();
    expect(await ended(stop, 'cancelled')).toMatchObject([{ data: { outcome: 'cancelled', what: 'stop' } }]);
    await reconciled({});
    const late = await exitOrder();
    expect(await ended(late, 'cancelled')).toEqual([]);
  });

  it('tells an exit the engine keeps trying to place once in a while', async () => {
    await openLong();
    const trailing = await exitOrder({
      execution: 'synthetic',
      orderType: { kind: 'trailing', distance: { unit: 'bps', value: 100 }, activationPrice: null },
    });
    const first = await exitOrder({ managedBy: trailing });
    const second = await exitOrder({ managedBy: trailing });
    expect(await ended(first, 'rejected', 'busy')).toMatchObject([{ data: { what: 'trailing' } }]);
    expect(await ended(second, 'rejected', 'busy')).toEqual([]);
    const gaveUp = await ended(trailing, 'expired', 'gave up: busy');
    expect(gaveUp).toMatchObject([{ data: { what: 'trailing', outcome: 'expired' } }]);
  });

  it('says an order never arrived, unless the wallet was paused for it', async () => {
    const lost = await insertOrder({ status: 'unknown' });
    expect(await ended(lost, 'expired', NEVER_ARRIVED)).toMatchObject([
      { data: { reason: 'it never reached the venue' } },
    ]);
    const silent = await insertOrder({ status: 'unknown' });
    await store.unansweredOrder(ref, SCOPE, {
      order: await orderNow(silent),
      symbol: 'BTC',
      venueName: 'Hyperliquid',
    });
    expect(await member.told()).toMatchObject([{ kind: 'agents.trading.unanswered' }]);
    expect(await ended(silent, 'expired', NEVER_ARRIVED)).toEqual([]);
  });
});
