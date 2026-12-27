import { describe, expect, it } from 'vitest';
import { applyOrderEvent, newOrder, type Order, type OrderEvent } from './order.ts';
import { reconcile, type OurOrders, type ReconcileInput } from './reconcile.ts';
import { BTC, d, fill, limitBuy } from './trading-fixtures.test-support.ts';
import type { OpenVenueOrder, VenueFillRecord } from './venue.ts';

const at = new Date(Date.UTC(2026, 11, 15, 12));
const sendBy = new Date(at.getTime() + 10_000);
const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const C = '33333333-3333-4333-8333-333333333333';

function order(id: string, ...events: OrderEvent[]): Order {
  return events.reduce(applyOrderEvent, newOrder(id, limitBuy('0.002', '97000'), 'native', at));
}
const submitted: OrderEvent = { type: 'submitted', at, sendBy };
const accepted = (venueOrderId: string): OrderEvent => ({ type: 'accepted', at, venueOrderId });

function venueOpen(venueOrderId: string, orderId: string | undefined): OpenVenueOrder {
  return {
    venueOrderId,
    orderId,
    status: 'open',
    reason: null,
    market: BTC,
    side: 'buy',
    size: d('0.002'),
    remaining: d('0.002'),
    price: d('97000'),
    reduceOnly: false,
  };
}

function venueFill(
  venueOrderId: string,
  orderId: string | undefined,
  size = '0.001',
  kind: VenueFillRecord['kind'] = 'trade',
): VenueFillRecord {
  return { ...fill('buy', size, '97000', '0.04'), venueOrderId, orderId, kind, closedPnl: d('0') };
}

function ours(...orders: Order[]): OurOrders {
  return {
    ids: new Set(orders.map((o) => o.id)),
    byVenueId: new Map(orders.flatMap((o) => (o.venueOrderId === null ? [] : [[o.venueOrderId, o.id] as const]))),
  };
}

describe('reconciliation', () => {
  it('accepts an order the venue lists, and leaves alone what it already knew', () => {
    const waiting = order(A, submitted);
    const known = order(B, submitted, accepted('20'));
    const result = reconcile({
      stableIds: true,
      exactSizes: true,
      now: at,
      orders: [waiting, known],
      ours: ours(waiting, known),
      open: [venueOpen('10', A), venueOpen('20', B)],
      fills: [],
    });
    expect(result.events.get(A)).toEqual([{ type: 'accepted', at, venueOrderId: '10' }]);
    expect(result.events.has(B)).toBe(false);
    expect(result.lookups).toEqual([]);
    expect(result.foreignOrders).toEqual([]);
  });

  it('turns fills into events of their order, by client id or by venue order id', () => {
    const byClient = order(A, submitted);
    const byVenue = order(B, submitted, accepted('20'));
    const first = venueFill('10', A);
    const second = venueFill('20', undefined);
    const result = reconcile({
      stableIds: true,
      exactSizes: true,
      now: at,
      orders: [byClient, byVenue],
      ours: ours(byClient, byVenue),
      open: [],
      fills: [first, second],
    });
    // The fill tells the order arrived, even though the send had no answer.
    expect(result.events.get(A)?.map((e) => e.type)).toEqual(['accepted', 'fill']);
    expect(result.events.get(B)?.map((e) => e.type)).toEqual(['fill']);
    expect(result.fills.map((f) => f.orderId)).toEqual([A, B]);
    expect(result.foreignFills).toEqual([]);
    const after = (result.events.get(A) ?? []).reduce(applyOrderEvent, byClient);
    expect(after).toMatchObject({ status: 'partially_filled', venueOrderId: '10', filled: '0.001' });
  });

  it('looks up our native orders the venue no longer lists, never a pending or synthetic one', () => {
    const gone = order(B, submitted, accepted('20'));
    const unknown = applyOrderEvent(order(C, submitted), { type: 'timed-out', at });
    const pending = order(A);
    const synthetic = { ...order('44444444-4444-4444-8444-444444444444', submitted), execution: 'synthetic' as const };
    const result = reconcile({
      stableIds: true,
      exactSizes: true,
      now: at,
      orders: [gone, unknown, pending, synthetic],
      ours: ours(gone, unknown, pending, synthetic),
      open: [],
      fills: [],
    });
    expect(result.lookups).toEqual([B, C]);
  });

  it('tells orders and trades of someone else, but not the venue’s liquidations', () => {
    const mine = order(A, submitted, accepted('10'));
    const result = reconcile({
      stableIds: true,
      exactSizes: true,
      now: at,
      orders: [mine],
      ours: ours(mine),
      open: [venueOpen('10', A), venueOpen('99', undefined), venueOpen('98', B)],
      fills: [venueFill('97', undefined), venueFill('96', undefined, '0.001', 'liquidation')],
    });
    expect(result.foreignOrders.map((o) => o.venueOrderId)).toEqual(['99', '98']);
    expect(result.foreignFills.map((f) => f.venueOrderId)).toEqual(['97']);
    expect(result.fills.map((f) => f.orderId)).toEqual([null, null]);
  });

  it('counts a late fill of a final order, read once', () => {
    const cancelled = order(A, submitted, accepted('10'), { type: 'cancelled', at });
    const late = venueFill('10', A);
    const result = reconcile({
      stableIds: true,
      exactSizes: true,
      now: at,
      orders: [cancelled],
      ours: ours(cancelled),
      open: [],
      fills: [late],
    });
    const after = (result.events.get(A) ?? []).reduce(applyOrderEvent, cancelled);
    expect(after).toMatchObject({ status: 'cancelled', filled: '0.001' });
    expect((result.events.get(A) ?? []).reduce(applyOrderEvent, after)).toEqual(after);
  });

  describe('where a stop that triggers goes on under another id', () => {
    const stopIntent = {
      ...limitBuy('0.002', '97000'),
      side: 'sell' as const,
      reduceOnly: true,
      type: { kind: 'trigger', trigger: 'stop', triggerPrice: d('95000'), worstPrice: d('94000') } as const,
    };
    const stop = [submitted, accepted('20')].reduce(applyOrderEvent, newOrder(B, stopIntent, 'native', at));
    const read = (secondsAgo: number, stableIds: boolean) => {
      const seen = new Date(at.getTime() - secondsAgo * 1000);
      return reconcile({
        stableIds,
        exactSizes: true,
        now: at,
        orders: [stop],
        ours: ours(stop),
        open: [
          venueOpen('20', B),
          { ...venueOpen('21', undefined), side: 'sell', reduceOnly: true, placedAt: seen },
          // The other way, or able to open: nothing a stop of ours could have become.
          { ...venueOpen('22', undefined), reduceOnly: true, placedAt: seen },
          { ...venueOpen('23', undefined), side: 'sell', placedAt: seen },
        ],
        fills: [{ ...venueFill('21', undefined), side: 'sell', at: seen }],
      });
    };

    it('looks the stop up first, and leaves the unknown order and its trade out for a while', () => {
      const result = read(5, false);
      expect(result.lookups).toEqual([B]);
      expect(result.foreignOrders.map((o) => o.venueOrderId)).toEqual(['22', '23']);
      expect(result.foreignFills).toEqual([]);
      expect(result.fills).toEqual([]);
    });

    it('calls them foreign once a stop would have been settled, or where ids do not change', () => {
      for (const result of [read(60, false), read(5, true)]) {
        expect(result.lookups).toEqual([]);
        expect(result.foreignOrders.map((o) => o.venueOrderId)).toEqual(['21', '22', '23']);
        expect(result.foreignFills.map((f) => f.venueOrderId)).toEqual(['21']);
      }
    });
  });

  describe("with a trailing stop of the venue's, which has no id of ours (ADR 0058)", () => {
    const intent = {
      ...limitBuy('0.002', '97000'),
      side: 'sell' as const,
      reduceOnly: true,
      type: { kind: 'trailing', distance: { unit: 'bps', value: 100 }, activationPrice: null } as const,
    };
    const sent = [submitted].reduce(applyOrderEvent, newOrder(B, intent, 'native', at));
    const stop = applyOrderEvent(sent, accepted('20'));
    const read = (order: Order, over: Partial<ReconcileInput>, stableIds = true) =>
      reconcile({
        stableIds,
        exactSizes: true,
        now: at,
        orders: [order],
        ours: ours(order),
        open: [],
        fills: [],
        ...over,
      });
    const seen = new Date(at.getTime() - 5000);
    const unknown = { ...venueOpen('20', undefined), side: 'sell' as const, reduceOnly: true, placedAt: seen };

    it('knows it by the id the venue gave', () => {
      const result = read(stop, { open: [unknown] });
      expect(result.foreignOrders).toEqual([]);
      expect(result.lookups).toEqual([]);
    });

    it('looks it up before it calls foreign one found before its answer', () => {
      const result = read(sent, { open: [unknown] });
      expect(result.foreignOrders).toEqual([]);
      expect(result.lookups).toEqual([B]);
    });

    it('looks it up before it calls foreign the trade of the order it left, whatever id that carries', () => {
      const stranger = '0190a1b2-c3d4-4e5f-8a9b-0c1d2e3f4aff';
      for (const id of [undefined, stranger]) {
        for (const stableIds of [true, false]) {
          const fill = { ...venueFill('21', id), side: 'sell' as const, at: seen };
          const result = read(stop, { fills: [fill] }, stableIds);
          expect(result.foreignFills).toEqual([]);
          expect(result.lookups).toEqual([B]);
        }
      }
      const old = { ...venueFill('21', stranger), side: 'sell' as const, at: new Date(at.getTime() - 60_000) };
      expect(read(stop, { fills: [old] }).foreignFills).toHaveLength(1);
    });
  });

  describe('an order known by the id it was signed with (Arch)', () => {
    const signed: Order = { ...order(A, submitted), sentAs: 'n7' };
    const known: OurOrders = { ids: new Set(), byVenueId: new Map([['n7', A]]) };
    const read = (order: Order, over: Partial<ReconcileInput>) =>
      reconcile({
        stableIds: false,
        exactSizes: true,
        now: at,
        orders: [order],
        ours: known,
        open: [],
        fills: [],
        ...over,
      });
    const resting = { ...venueOpen('41', undefined), sentAs: 'n7' };

    it('is ours before the venue answered', () => {
      const result = read(signed, { open: [resting] });
      expect(result.foreignOrders).toEqual([]);
      expect(result.events.get(A)).toEqual([{ type: 'accepted', at, venueOrderId: '41' }]);
    });

    it('takes the id the venue gives it later, and keeps it while it is listed', () => {
      const waiting = applyOrderEvent(signed, accepted('n7'));
      expect(read(waiting, { open: [resting] }).events.get(A)).toEqual([
        { type: 'renumbered', at, venueOrderId: '41' },
      ]);
      const placed = applyOrderEvent(signed, accepted('41'));
      const another = { ...resting, venueOrderId: '40' };
      expect(read(placed, { open: [another, resting] }).events.size).toBe(0);
    });

    it('owns its trades by that id, and those stored when the venue has forgotten it', () => {
      const trade = { ...venueFill('41', undefined), sentAs: 'n7' };
      expect(read(signed, { fills: [trade] }).fills[0]?.orderId).toBe(A);
      const forgotten = venueFill('fill:9', undefined);
      const answered = applyOrderEvent(signed, accepted('41'));
      expect(read(answered, { fills: [forgotten] }).foreignFills).toHaveLength(1);
      const stored = { ...known, byFillId: new Map([[forgotten.id, A]]) };
      expect(read(answered, { fills: [forgotten], ours: stored }).fills[0]?.orderId).toBe(A);
    });
  });
});
