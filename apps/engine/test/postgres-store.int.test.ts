import { randomUUID } from 'node:crypto';
import { applyOrderEvent, DEFAULT_LIQUIDATION_GUARD, HYPERLIQUID, newOrder, PACIFICA } from '@defigents/core';
import {
  claimEngineLeases,
  createDatabase,
  releaseEngineLeases,
  schema,
  withTenant,
  type DatabaseHandle,
} from '@defigents/db';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { PostgresEngineStore } from '../src/postgres-store.ts';
import type { VenueScope, WalletRef } from '../src/store.ts';
import { BTC, d, marketBuy, T0 } from './fakes.ts';

const SCOPE: VenueScope = { venue: HYPERLIQUID, network: 'mainnet' };
const ADDRESS = '0x00000000000000000000000000000000000E0002';

let owner: DatabaseHandle;
let handle: DatabaseHandle;
let store: PostgresEngineStore;
let ref: WalletRef;

async function insertOrder(extra: Partial<typeof schema.tradeOrders.$inferInsert> = {}): Promise<string> {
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
      size: '0.001',
      orderType: { kind: 'market', worstPrice: '101000' },
      execution: 'native',
      ...extra,
    }),
  );
  return id;
}

beforeAll(async () => {
  owner = createDatabase({ connectionString: inject('ownerUrl') });
  handle = createDatabase({ connectionString: inject('appUrl') });
  store = new PostgresEngineStore(handle.db);
  const tenantId = randomUUID();
  const walletId = await withTenant(handle.db, { tenantId }, async (tx) => {
    await tx.insert(schema.tenants).values({ id: tenantId, name: 'engine test' });
    const [row] = await tx
      .insert(schema.managedWallets)
      .values({
        tenantId,
        name: 'Trading',
        goal: 'trading',
        origin: 'created',
        state: 'active',
        evmAddress: ADDRESS,
        confirmedAt: new Date(),
      })
      .returning({ id: schema.managedWallets.id });
    if (!row) throw new Error('wallet not inserted');
    return row.id;
  });
  ref = { tenantId, walletId };
});

afterAll(async () => {
  await releaseEngineLeases(handle.db, 'engine-test');
  await handle.close();
  await owner.close();
});

describe('PostgresEngineStore', () => {
  it('reads the wallet with its address in lowercase', async () => {
    expect(await store.wallet(ref)).toEqual({
      ...ref,
      name: 'Trading',
      evmAddress: ADDRESS.toLowerCase(),
      solanaAddress: null,
      archAddress: null,
      paused: false,
    });
    expect(await store.wallet({ ...ref, walletId: randomUUID() })).toBeUndefined();
  });

  it('holds a lease on the wallet', async () => {
    const held = await claimEngineLeases(handle.db, 'engine-test', 60);
    expect(held).toContainEqual(ref);
  });

  it('reads live orders back as written, and saves their new states', async () => {
    const entry = await insertOrder({ mandateId: null, leverage: 5 });
    const exit = await insertOrder({
      parentId: entry,
      side: 'sell',
      reduceOnly: true,
      orderType: { kind: 'trigger', trigger: 'stop', triggerPrice: '95000', worstPrice: '94000' },
    });
    const live = await store.liveOrders(ref, SCOPE);
    expect(live.map((o) => o.order.id)).toEqual([entry, exit]);
    expect(live[0]).toMatchObject({ parentId: null, leverage: 5, crossMargin: false, cancelRequested: false });
    expect(live[0]?.order).toMatchObject({ status: 'pending', intent: marketBuy('0.001', '101000'), filled: d('0') });
    expect(live[1]?.parentId).toBe(entry);

    const sent = live.map((o) =>
      applyOrderEvent(o.order, { type: 'submitted', at: T0, sendBy: new Date(T0.getTime() + 20_000) }),
    );
    await store.saveOrders(ref, sent, { submittedAt: T0 });
    expect(await store.sentSince(ref, new Date(T0.getTime() - 1))).toBe(2);
    // The platform's rate is the wallet's: orders sent on another venue count too.
    await insertOrder({ venue: PACIFICA, status: 'filled', submittedAt: T0 });
    expect(await store.sentSince(ref, new Date(T0.getTime() - 1))).toBe(3);
    expect(await store.liveOrders(ref, { ...SCOPE, venue: PACIFICA })).toEqual([]);
    const [first] = await store.ordersByIds(ref, [entry]);
    expect(first).toMatchObject({ submittedAt: T0, order: { status: 'submitted' } });
  });

  it('reads which order another one takes the place of (Agents 8-4d)', async () => {
    const old = await insertOrder({ status: 'cancelled' });
    const next = await insertOrder({ status: 'cancelled', replaces: old });
    const stored = await store.ordersByIds(ref, [next]);
    expect(stored.map((o) => o.replaces)).toEqual([old]);
  });

  it('stores a reconciliation: fills once, positions replaced, events once', async () => {
    const id = await insertOrder({ status: 'open', venueOrderId: '1234' });
    const [stored] = await store.ordersByIds(ref, [id]);
    if (!stored) throw new Error('order not read');
    const fill = {
      id: `fill-${id}`,
      market: BTC,
      side: 'buy' as const,
      size: d('0.001'),
      price: d('100000'),
      fee: d('0.05'),
      at: T0,
      orderId: id,
      venueOrderId: '1234',
      kind: 'trade' as const,
      closedPnl: d('0'),
    };
    const filled = applyOrderEvent(stored.order, { type: 'fill', at: T0, fill });
    const position = { market: BTC, size: d('0.001'), entryPrice: d('100000'), liquidationPrice: null, leverage: 5 };
    const write = {
      orders: [filled],
      fills: [{ fill, orderId: id }],
      positions: [position],
      funding: [{ market: BTC, at: T0, amount: d('-0.01'), rate: d('0.0000125'), size: d('0.001') }],
      events: [{ kind: 'order-conflict' as const, orderId: id, details: { note: 'test' }, once: `c-${id}` }],
    };
    await store.saveReconciliation(ref, SCOPE, write);
    await store.saveReconciliation(ref, SCOPE, write);

    const [again] = await store.ordersByIds(ref, [id]);
    expect(again?.order).toMatchObject({ status: 'filled', fillIds: [fill.id] });
    const cursors = await store.cursors(ref, SCOPE);
    expect(cursors).toEqual({ lastFillAt: T0, lastFundingAt: T0, positions: 1 });
    const none = { ids: [], venueOrderIds: [], fillIds: [] };
    const known = await store.knownOrders(ref, SCOPE, { ...none, venueOrderIds: ['1234'], fillIds: [fill.id, 'x'] });
    expect(known.byVenueId.get('1234')).toBe(id);
    expect([...(known.byFillId ?? [])]).toEqual([[fill.id, id]]);
    // Known by the id it was signed with too, before the venue gives it one (Arch).
    await store.saveOrders(ref, [{ ...stored.order, sentAs: 'n77' }]);
    const signedAs = await store.knownOrders(ref, SCOPE, { ...none, venueOrderIds: ['n77'] });
    expect(signedAs.byVenueId.get('n77')).toBe(id);
    const events = await withTenant(handle.db, ref, (tx) =>
      tx.select().from(schema.tradeEvents).where(eq(schema.tradeEvents.walletId, ref.walletId)),
    );
    expect(events.filter((e) => e.kind === 'order-conflict')).toHaveLength(1);

    await store.saveReconciliation(ref, SCOPE, {
      ...write,
      orders: [],
      fills: [],
      funding: [],
      events: [],
      positions: [],
    });
    expect((await store.cursors(ref, SCOPE)).positions).toBe(0);
  });

  it('pauses the wallet, audits and alerts once on foreign trading', async () => {
    const activity = {
      events: [{ kind: 'foreign-order' as const, orderId: null, details: { venueOrderId: '999' }, once: '999' }],
      orders: 1,
      trades: 0,
      venueName: 'Hyperliquid',
    };
    await store.foreignActivity(ref, SCOPE, activity);
    await store.foreignActivity(ref, SCOPE, activity);

    expect((await store.wallet(ref))?.paused).toBe(true);
    const audit = await withTenant(handle.db, ref, (tx) =>
      tx.select().from(schema.auditLog).where(eq(schema.auditLog.action, 'agents.wallet.foreign-trading')),
    );
    expect(audit).toHaveLength(1);
    // Venue ids are the venue's own: the same number on another venue is something new.
    await store.foreignActivity(ref, { ...SCOPE, venue: PACIFICA }, { ...activity, venueName: 'Pacifica' });
    const seen = await withTenant(handle.db, ref, (tx) =>
      tx.select().from(schema.tradeEvents).where(eq(schema.tradeEvents.kind, 'foreign-order')),
    );
    expect(seen.map((e) => e.venue).sort((a, b) => a.localeCompare(b))).toEqual([HYPERLIQUID, PACIFICA]);
    // The alert goes to the workspace's members: this one has none, so the call only has to succeed.
  });

  it('pauses the wallet and records once an order nobody can find', async () => {
    await withTenant(handle.db, ref, (tx) => tx.update(schema.managedWallets).set({ pausedAt: null }));
    const id = await insertOrder({ status: 'unknown', sendBy: T0 });
    const [stored] = await store.ordersByIds(ref, [id]);
    if (!stored) throw new Error('order not found');
    const unanswered = { order: stored.order, symbol: 'BTC', venueName: 'Pacifica' };
    await store.unansweredOrder(ref, SCOPE, unanswered);
    await store.unansweredOrder(ref, SCOPE, unanswered);

    expect((await store.wallet(ref))?.paused).toBe(true);
    const [events, audit] = await withTenant(handle.db, ref, async (tx) => [
      await tx.select().from(schema.tradeEvents).where(eq(schema.tradeEvents.kind, 'order-unanswered')),
      await tx.select().from(schema.auditLog).where(eq(schema.auditLog.action, 'agents.wallet.unanswered-order')),
    ]);
    expect(events).toMatchObject([
      { orderId: id, details: { market: BTC, side: 'buy', size: '0.001', sendBy: T0.toISOString() } },
    ]);
    expect(audit).toMatchObject([{ target: ref.walletId, data: { orderId: id, paused: true } }]);
  });

  it('keeps a new order of core in the same shape it reads back', () => {
    // A guard on the test data: `marketBuy` is what the API writes as `market` with these values.
    expect(newOrder('x', marketBuy('0.001', '101000'), 'native', T0).intent.type).toEqual({
      kind: 'market',
      worstPrice: d('101000'),
    });
  });

  it('keeps managed exits: their stops, their memory, the cancels asked and the send times', async () => {
    const managed = await insertOrder({
      side: 'sell',
      reduceOnly: true,
      execution: 'synthetic',
      orderType: { kind: 'time-exit', at: '2026-12-17T10:00:00.000Z' },
    });
    const carrier = newOrder(
      randomUUID(),
      marketBuy('0.001', '99000', { side: 'sell', reduceOnly: true }),
      'native',
      T0,
    );
    await store.addOrders(ref, SCOPE, [{ order: carrier, managedBy: managed, origin: 'user', triggeredAt: T0 }]);
    const state = { best: d('101000'), stop: d('99990'), placedAt: T0, retries: 1 };
    await store.saveManagedState(ref, managed, state);

    const [exit] = await store.ordersByIds(ref, [managed]);
    expect(exit).toMatchObject({ engineState: state, order: { execution: 'synthetic' } });
    expect(exit?.order.intent.type).toEqual({ kind: 'time-exit', at: new Date('2026-12-17T10:00:00Z') });
    const [stop] = await store.managedOrders(ref, [managed]);
    expect(stop).toMatchObject({ managedBy: managed, order: { id: carrier.id, status: 'pending' } });

    const answeredAt = new Date(T0.getTime() + 300);
    await store.saveOrders(ref, [{ ...carrier, status: 'open', venueOrderId: '991' }], { answeredAt });
    await store.requestCancels(ref, [carrier.id]);
    const [row] = await withTenant(handle.db, ref, (tx) =>
      tx.select().from(schema.tradeOrders).where(eq(schema.tradeOrders.id, carrier.id)),
    );
    expect(row).toMatchObject({ triggeredAt: T0, answeredAt, status: 'open' });
    expect(row?.cancelRequestedAt).not.toBeNull();
  });

  it('reads back the positions the last reconciliation stored', async () => {
    await store.saveReconciliation(ref, SCOPE, {
      orders: [],
      fills: [],
      positions: [{ market: BTC, size: d('-0.002'), entryPrice: d('100000'), liquidationPrice: null, leverage: 5 }],
      funding: [],
      events: [],
    });
    expect(await store.positions(ref, SCOPE)).toEqual([
      { market: BTC, size: '-0.002', entryPrice: '100000', liquidationPrice: null, leverage: 5 },
    ]);
  });

  it('carries a flatten from open to its end, one open at a time', async () => {
    expect(await store.openFlatten(ref, SCOPE)).toBeUndefined();
    const [asked] = await withTenant(handle.db, ref, (tx) =>
      tx
        .insert(schema.tradeFlattens)
        .values({
          tenantId: ref.tenantId,
          walletId: ref.walletId,
          venue: SCOPE.venue,
          network: SCOPE.network,
          scope: 'wallet',
        })
        .returning({ id: schema.tradeFlattens.id }),
    );
    const open = await store.openFlatten(ref, SCOPE);
    expect(open).toMatchObject({ id: asked?.id, closes: 0, positions: 0 });
    await store.saveFlattenProgress(ref, open?.id ?? '', { closes: 1, positions: 1 });
    expect(await store.openFlatten(ref, SCOPE)).toMatchObject({ closes: 1, positions: 1 });
    expect((await store.guardView(ref, SCOPE)).flattening).toBe(true);
    await store.finishFlatten(ref, open?.id ?? '', {
      status: 'done',
      reason: null,
      closes: 1,
      positions: 1,
      venueName: 'Hyperliquid',
    });
    expect(await store.openFlatten(ref, SCOPE)).toBeUndefined();
    const [row] = await withTenant(handle.db, ref, (tx) =>
      tx
        .select()
        .from(schema.tradeFlattens)
        .where(eq(schema.tradeFlattens.id, asked?.id ?? '')),
    );
    expect(row).toMatchObject({ status: 'done', closes: 1, positions: 1 });
    expect(row?.finishedAt).not.toBeNull();
  });

  it('gives the guard its thresholds, the positions and its last reductions', async () => {
    const before = await store.guardView(ref, SCOPE);
    expect(before).toMatchObject({ guard: DEFAULT_LIQUIDATION_GUARD, flattening: false, reducing: new Set() });
    expect(before.positions).toHaveLength(1);
    const reduction = newOrder(randomUUID(), marketBuy('0.0005', '103000', { reduceOnly: true }), 'native', T0);
    await store.guardReduce(
      ref,
      SCOPE,
      { order: reduction, managedBy: null, origin: 'guard', triggeredAt: T0 },
      {
        venue: 'Hyperliquid',
        market: 'BTC',
        side: 'short',
        distance: '4.0',
        liquidationPrice: '104000',
        reduced: '0.0005',
      },
    );
    await withTenant(handle.db, ref, (tx) =>
      tx.insert(schema.liquidationGuards).values({ tenantId: ref.tenantId, walletId: ref.walletId, reducePercent: 50 }),
    );
    const after = await store.guardView(ref, SCOPE);
    expect(after.guard).toEqual({ ...DEFAULT_LIQUIDATION_GUARD, reducePercent: 50 });
    expect(after.lastReduceAt.get(BTC)).toEqual(T0);
    expect(after.reducing).toEqual(new Set([BTC]));
    const [stored] = await store.ordersByIds(ref, [reduction.id]);
    expect(stored).toMatchObject({ origin: 'guard', managedBy: null, order: { status: 'pending' } });
  });

  it('writes the close of a position its stop left open, and queues the message', async () => {
    const close = newOrder(randomUUID(), marketBuy('0.0005', '103000', { reduceOnly: true }), 'native', T0);
    const order = { order: close, managedBy: null, origin: 'guard', triggeredAt: T0 } as const;
    const position = { venue: 'Imperial', market: 'BTC', side: 'short', size: '0.0005' } as const;
    await store.missedStop(ref, SCOPE, order, { ...position, trigger: '101000', again: false, stopId: randomUUID() });
    expect(await store.ordersByIds(ref, [close.id])).toMatchObject([{ origin: 'guard', order: { status: 'pending' } }]);
    const queued = await withTenant(handle.db, ref, (tx) =>
      tx.select().from(schema.auditLog).where(eq(schema.auditLog.action, 'agents.trading.stop-missed')),
    );
    expect(queued).toMatchObject([{ target: ref.walletId, data: { orderId: close.id } }]);
  });
});
