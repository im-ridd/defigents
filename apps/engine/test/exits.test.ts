import {
  DEFAULT_MANAGED_OPTIONS,
  type OpenVenueOrder,
  type OrderIntent,
  type VenueOrderRequest,
} from '@defigents/core';
import { describe, expect, it } from 'vitest';
import { ExitManager } from '../src/exits.ts';
import { Reconciler } from '../src/reconciler.ts';
import { WalletRunner } from '../src/runner.ts';
import { OrderSender } from '../src/sender.ts';
import { TrailBoard } from '../src/trail-board.ts';
import { BTC, d, FakeVenue, fill, harness, marketBuy, orderId, REF, stopSell, T0, type Harness } from './fakes.ts';

const later = (ms: number): Date => new Date(T0.getTime() + ms);

function exitOf(type: OrderIntent['type'], size = '0.002'): OrderIntent {
  return { ...stopSell(size, '1', '1'), type };
}

const TRAILING = exitOf({ kind: 'trailing', distance: { unit: 'bps', value: 100 }, activationPrice: null });

function price(h: Harness, value: string, at: Date): void {
  h.at(at);
  h.prices.ticks([{ market: BTC, kind: 'mid', price: d(value), at }]);
}

function held(h: Harness, size: string): void {
  h.store.held = [{ market: BTC, size: d(size), entryPrice: d('100000'), liquidationPrice: null, leverage: 5 }];
  h.venue.state = { ...h.venue.state, positions: h.store.held };
}

function parts(h: Harness) {
  return {
    exits: new ExitManager(h.deps, REF),
    sender: new OrderSender(h.deps, REF),
    reconciler: new Reconciler(h.deps, REF),
  };
}

describe('ExitManager', () => {
  it('arms a trailing stop once its entry filled and places a stop sized to the position', async () => {
    const h = harness();
    const entry = h.store.add(marketBuy('0.002', '101000'));
    const trailing = h.store.addManaged(TRAILING, { managedBy: entry });
    const { exits, sender } = parts(h);

    expect(await exits.run()).toBe(false);
    expect(h.store.status(trailing)).toBe('pending');

    h.store.orders.set(entry, {
      ...h.store.get(entry),
      order: { ...h.store.get(entry).order, status: 'filled', filled: d('0.002') },
    });
    held(h, '0.0015');
    expect(await exits.run()).toBe(true);

    expect(h.store.status(trailing)).toBe('open');
    const [carrier] = h.store.managedBy(trailing);
    expect(carrier?.order.intent).toMatchObject({
      side: 'sell',
      size: '0.0015',
      reduceOnly: true,
      type: { kind: 'trigger', trigger: 'stop', triggerPrice: '99000' },
    });
    expect(h.store.triggeredAt.get(carrier?.order.id ?? '')).toEqual(T0);
    expect(h.store.get(trailing).engineState).toMatchObject({ best: '100000', stop: '99000' });

    // The sender sends it on its own, with no mandate: it only reduces.
    h.venue.onSubmit = () => [{ status: 'open', venueOrderId: 'stop-v1' }];
    expect(await sender.sendPending()).toBe(true);
    expect(h.signer.calls.at(-1)?.mandateId).toBeNull();
    expect(h.store.get(carrier?.order.id ?? '').order.status).toBe('open');
    expect(h.store.answeredAt.get(carrier?.order.id ?? '')).toEqual(T0);
  });

  it('moves the stop up with the price, cancelling the old one only once the new one is on the venue', async () => {
    const h = harness();
    held(h, '0.002');
    const trailing = h.store.addManaged(TRAILING);
    const { exits, sender } = parts(h);
    h.venue.onSubmit = (signed) =>
      ((signed.action.orders ?? []) as string[]).map((id) => ({ status: 'open', venueOrderId: `v-${id.slice(-4)}` }));

    await exits.run();
    await sender.sendPending();
    const [first] = h.store.managedBy(trailing);

    price(h, '101000', later(31_000));
    expect(await exits.run()).toBe(true);
    const second = h.store.managedBy(trailing).at(-1);
    expect(second?.order.intent.type).toMatchObject({ triggerPrice: '99990' });
    expect(h.store.get(first?.order.id ?? '').cancelRequested).toBe(false);

    await sender.sendPending();
    expect(await exits.run()).toBe(true);
    expect(h.store.get(first?.order.id ?? '').cancelRequested).toBe(true);
    expect(h.store.get(second?.order.id ?? '').cancelRequested).toBe(false);
  });

  it('closes the position at its time with a market order', async () => {
    const h = harness();
    held(h, '0.002');
    const timeExit = h.store.addManaged(exitOf({ kind: 'time-exit', at: later(60_000) }));
    const { exits } = parts(h);

    expect(await exits.run()).toBe(false);
    price(h, '100000', later(61_000));
    expect(await exits.run()).toBe(true);

    expect(h.store.managedBy(timeExit)[0]?.order.intent).toMatchObject({
      side: 'sell',
      size: '0.002',
      type: { kind: 'market', worstPrice: '99000' },
    });
  });

  it('ends exits whose entry never filled, and fills them from their stops', async () => {
    const h = harness();
    const entry = h.store.add(marketBuy('0.002', '101000'), { order: { status: 'cancelled' } });
    const never = h.store.addManaged(TRAILING, { managedBy: entry });
    const { exits } = parts(h);
    await exits.run();
    expect(h.store.get(never).order).toMatchObject({ status: 'cancelled', reason: 'its entry did not fill' });

    held(h, '0.002');
    const trailing = h.store.addManaged(TRAILING, { order: { status: 'open' } });
    h.store.add(stopSell('0.002', '99000', '94050'), {
      managedBy: trailing,
      mandateId: null,
      order: { status: 'filled', filled: d('0.002') },
    });
    h.at(later(10_000));
    await exits.run();
    expect(h.store.get(trailing).order).toMatchObject({ status: 'filled', filled: '0.002' });
  });
});

describe("ExitManager with the venue's own trailing stop (ADR 0058)", () => {
  class TrailingVenue extends FakeVenue {
    readonly asked: VenueOrderRequest[] = [];

    override orderActions(orders: readonly VenueOrderRequest[], now: Date) {
      this.asked.push(...orders);
      return super.orderActions(orders, now);
    }
  }

  /** A trailing exit whose stop is on the venue. */
  async function placed() {
    const venue = new TrailingVenue();
    const h = harness(venue);
    held(h, '0.002');
    h.store.held = h.store.held.map((p) => ({ ...p, id: 'position-1' }));
    h.venue.state = { ...h.venue.state, positions: h.store.held };
    const trails = new TrailBoard();
    const options = { ...DEFAULT_MANAGED_OPTIONS, trailing: { share: true } };
    const exits = new ExitManager(h.deps, REF, options, trails);
    const sender = new OrderSender(h.deps, REF);
    const reconciler = new Reconciler(h.deps, REF, trails);
    const trailing = h.store.addManaged(TRAILING);
    h.venue.onSubmit = () => [{ status: 'open', venueOrderId: 'trail-1' }];
    await exits.run();
    await sender.sendPending();
    const carrier = h.store.managedBy(trailing)[0]?.order.id ?? '';
    /** As the venue lists it. */
    const listed: OpenVenueOrder = {
      venueOrderId: 'trail-1',
      orderId: undefined,
      status: 'open',
      reason: null,
      market: BTC,
      side: 'sell',
      size: d('0.002'),
      remaining: d('0.002'),
      price: d('94050'),
      reduceOnly: true,
      placedAt: T0,
      trail: { level: d('100980'), best: d('102000') },
    };
    return { h, venue, exits, sender, reconciler, trailing, carrier, listed };
  }
  const carriers = (h: Harness, id: string) => h.store.managedBy(id).map((o) => o.order.intent.type.kind);

  it('places it once, for the position held, and shows the level the venue says', async () => {
    const { h, venue, exits, reconciler, trailing, carrier, listed } = await placed();
    expect(venue.asked).toMatchObject([
      { orderId: carrier, positionId: 'position-1', intent: { type: TRAILING.type } },
    ]);
    expect(h.signer.calls.at(-1)?.mandateId).toBeNull();
    expect(h.store.get(trailing).engineState).toMatchObject({ stop: '99000', keeper: 'venue' });

    h.venue.open = [listed];
    price(h, '101500', later(61_000));
    await reconciler.run();
    price(h, '101500', later(61_000));
    await exits.run();
    expect(h.store.get(trailing).engineState).toMatchObject({ best: '102000', stop: '100980' });
    expect(carriers(h, trailing)).toEqual(['trailing']);
    expect(h.store.foreign).toEqual([]);
  });

  it('puts its own stop back at once when the venue takes it off', async () => {
    const { h, exits, reconciler, trailing, carrier } = await placed();
    h.venue.open = [];
    h.venue.views = new Map([[carrier, { venueOrderId: 'trail-1', status: 'cancelled', reason: 'failed' }]]);
    price(h, '99500', later(61_000));
    await reconciler.run();
    expect(h.store.status(carrier)).toBe('cancelled');
    price(h, '99500', later(61_000));
    expect(await exits.run()).toBe(true);
    expect(carriers(h, trailing)).toEqual(['trailing', 'trigger']);
    expect(h.store.managedBy(trailing).at(-1)?.order.intent.type).toMatchObject({ triggerPrice: '99000' });
  });

  it('ends with the trade of the order the venue left when it fired', async () => {
    const { h, exits, reconciler, trailing, carrier } = await placed();
    const left = { ...fill('f1', h.store.get(carrier), '0.002', later(60_000), 'child-1'), orderId: orderId() };
    h.venue.open = [];
    h.venue.fillList = [left];
    h.venue.views = new Map([
      [carrier, { venueOrderId: 'trail-1', status: 'filled', reason: null, successorId: 'child-1' }],
    ]);
    h.at(later(61_000));
    await reconciler.run();
    await exits.run();
    h.venue.state = { ...h.venue.state, positions: [] };
    h.at(later(62_000));
    await reconciler.run();
    await exits.run();
    expect(h.store.fillOwners.get('f1')).toBe(carrier);
    expect(h.store.foreign).toEqual([]);
    expect(h.store.get(trailing).order).toMatchObject({ status: 'filled', filled: '0.002' });
    expect(carriers(h, trailing)).toEqual(['trailing']);
  });
});

describe('OrderSender with orders that wait', () => {
  it('sends a take profit step once its entry filled, and cancels it when the entry did not', async () => {
    const h = harness();
    held(h, '0.002');
    const entry = h.store.add(marketBuy('0.002', '101000'), { order: { status: 'open' } });
    const step = h.store.add(
      {
        ...stopSell('0.001', '105000', '99750'),
        type: { kind: 'trigger', trigger: 'take-profit', triggerPrice: d('105000'), worstPrice: d('99750') },
      },
      { managedBy: entry, mandateId: null },
    );
    const { sender } = parts(h);

    expect(await sender.sendPending()).toBe(false);
    expect(h.store.status(step)).toBe('pending');

    h.store.orders.set(entry, {
      ...h.store.get(entry),
      order: { ...h.store.get(entry).order, status: 'filled', filled: d('0.002') },
    });
    expect(await sender.sendPending()).toBe(true);
    expect(h.store.status(step)).toBe('open');

    const other = h.store.add(marketBuy('0.002', '101000'), { order: { status: 'expired' } });
    const lost = h.store.add(stopSell('0.002', '95000', '90000'), { managedBy: other, mandateId: null });
    await sender.sendPending();
    expect(h.store.get(lost).order).toMatchObject({ status: 'cancelled', reason: 'its entry did not fill' });
  });

  it('sends the take profit steps together right after the reconciliation sees the entry fill', async () => {
    const h = harness();
    const entry = h.store.add(marketBuy('0.002', '101000'), {
      order: { status: 'open', venueOrderId: 'v-entry' },
      submittedAt: T0,
    });
    const step = (size: string, at: string): string =>
      h.store.add(
        {
          ...stopSell(size, at, '99750'),
          type: { kind: 'trigger', trigger: 'take-profit', triggerPrice: d(at), worstPrice: d('99750') },
        },
        { managedBy: entry, mandateId: null },
      );
    const first = step('0.001', '105000');
    const second = step('0.001', '110000');
    const { sender, reconciler } = parts(h);
    // Nothing filled yet: the reconciliation asks for no send.
    held(h, '0');
    h.venue.state = { ...h.venue.state, positions: [] };
    expect(await reconciler.run()).toBe(false);

    held(h, '0.002');
    h.venue.fillList = [fill('f1', h.store.get(entry), '0.002', later(500))];
    h.at(later(1_000));
    expect(await reconciler.run()).toBe(true);
    expect(h.store.status(entry)).toBe('filled');

    const before = h.venue.sent.length;
    expect(await sender.sendPending()).toBe(true);
    expect(h.venue.sent).toHaveLength(before + 1);
    expect(h.venue.sent.at(-1)?.action.orders).toEqual([first, second]);
    expect([h.store.status(first), h.store.status(second)]).toEqual(['open', 'open']);
  });

  it('never sends an order already asked to be cancelled', async () => {
    const h = harness();
    held(h, '0.002');
    const stop = h.store.add(stopSell('0.002', '99000', '94050'), { mandateId: null, cancelRequested: true });
    const { sender } = parts(h);

    expect(await sender.sendPending()).toBe(false);
    expect(h.venue.sent).toHaveLength(0);
    await sender.sendCancels();
    expect(h.store.status(stop)).toBe('cancelled');
  });

  it('cancels a managed exit here and its stop on the venue', async () => {
    const h = harness();
    const trailing = h.store.addManaged(TRAILING, { order: { status: 'open' }, cancelRequested: true });
    const stop = h.store.add(stopSell('0.002', '99000', '94050'), {
      managedBy: trailing,
      mandateId: null,
      order: { status: 'open', venueOrderId: 'v-1' },
    });
    const { sender } = parts(h);

    expect(await sender.sendCancels()).toBe(true);

    expect(h.store.status(trailing)).toBe('cancelled');
    expect(h.store.get(stop).cancelRequested).toBe(true);
    expect(h.venue.sent.at(-1)?.action).toEqual({ type: 'cancel', orders: [stop] });
  });
});

describe('Reconciler, one cancels the other', () => {
  it('ends the exits of a position that is gone, leaving the ones sent with an entry to the venue', async () => {
    const h = harness();
    const entry = h.store.add(marketBuy('0.002', '101000'), { order: { status: 'filled', filled: d('0.002') } });
    const child = h.store.add(stopSell('0.002', '95000', '90000'), {
      parentId: entry,
      mandateId: null,
      order: { status: 'open', venueOrderId: 'c-1' },
    });
    const trailing = h.store.addManaged(TRAILING, { managedBy: entry, order: { status: 'open' } });
    const carrier = h.store.add(stopSell('0.002', '99000', '94050'), {
      managedBy: trailing,
      mandateId: null,
      order: { status: 'open', venueOrderId: 'v-1' },
    });
    const step = h.store.add(stopSell('0.001', '97000', '92000'), {
      managedBy: entry,
      mandateId: null,
      order: { status: 'open', venueOrderId: 'v-2' },
    });
    h.venue.open = [];
    h.venue.views = new Map([
      [child, { venueOrderId: 'c-1', status: 'open', reason: null }],
      [carrier, { venueOrderId: 'v-1', status: 'open', reason: null }],
      [step, { venueOrderId: 'v-2', status: 'open', reason: null }],
    ]);
    h.venue.state = { ...h.venue.state, positions: [] };
    h.store.held = [{ market: BTC, size: d('0.002'), entryPrice: null, liquidationPrice: null, leverage: 5 }];
    const { reconciler } = parts(h);

    expect(await reconciler.run()).toBe(true);

    expect(h.store.get(trailing).order).toMatchObject({ status: 'cancelled', reason: 'the position is closed' });
    expect(h.store.get(carrier).cancelRequested).toBe(true);
    expect(h.store.get(step).cancelRequested).toBe(true);
    expect(h.store.get(child).cancelRequested).toBe(false);
  });

  it('leaves the exits alone while the position is there', async () => {
    const h = harness();
    held(h, '0.002');
    const trailing = h.store.addManaged(TRAILING, { order: { status: 'open' } });
    const { reconciler } = parts(h);
    expect(await reconciler.run()).toBe(false);
    expect(h.store.status(trailing)).toBe('open');
  });
});

describe('WalletRunner', () => {
  it('sends after the managed exits placed something', async () => {
    const done: string[] = [];
    const runner = new WalletRunner(
      REF,
      {
        send: () => {
          done.push('send');
          return Promise.resolve(false);
        },
        manage: () => {
          done.push('manage');
          return Promise.resolve(true);
        },
        reconcile: () => Promise.resolve(false),
      },
      () => true,
    );
    runner.request('manage');
    await runner.idle();
    expect(done).toEqual(['manage', 'send']);
  });
});
