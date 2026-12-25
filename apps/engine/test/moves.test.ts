import type { OpenVenueOrder, OrderIntent } from '@defigents/core';
import { describe, expect, it } from 'vitest';
import { Reconciler } from '../src/reconciler.ts';
import { eachOf, WalletRunner } from '../src/runner.ts';
import { OrderSender } from '../src/sender.ts';
import { BTC, d, fill, harness, marketBuy, REF, stopSell, T0, type Harness } from './fakes.ts';

/** Waiting orders moved to another price (Agents 8-4d, ADR 0053), as the API writes them. */

const later = (ms: number): Date => new Date(T0.getTime() + ms);
const limit = (price: string): Partial<OrderIntent> => ({
  type: { kind: 'limit', price: d(price), timeInForce: 'gtc' },
});
const resting = (venueOrderId: string) => ({ order: { status: 'open', venueOrderId } as const, submittedAt: T0 });

/** What the venue lists of ours: the orders on it, as the store knows them. */
function listed(h: Harness, ids: readonly string[]): OpenVenueOrder[] {
  return ids.map((id) => {
    const { intent, venueOrderId } = h.store.get(id).order;
    return {
      venueOrderId: venueOrderId ?? `v-${id.slice(-4)}`,
      orderId: id,
      status: 'open',
      reason: null,
      market: intent.market,
      side: intent.side,
      size: intent.size,
      remaining: intent.size,
      price: d('95000'),
      reduceOnly: intent.reduceOnly,
    };
  });
}

/** A venue that keeps what it is sent and drops what is cancelled. */
function book(h: Harness, ids: readonly string[]): Set<string> {
  const on = new Set(ids);
  const show = (): void => {
    h.venue.open = listed(h, [...on]);
  };
  h.venue.onSubmit = (signed) => {
    const orders = (signed.action.orders ?? []) as string[];
    if (signed.action.type === 'cancel') {
      for (const id of orders) {
        on.delete(id);
        h.venue.views.set(id, { venueOrderId: `v-${id.slice(-4)}`, status: 'cancelled', reason: null });
      }
    } else for (const id of orders) on.add(id);
    show();
    return orders.map((id) => ({ status: 'open', venueOrderId: `v-${id.slice(-4)}` }));
  };
  show();
  return on;
}

function held(h: Harness, size: string): void {
  const positions =
    size === '0' ? [] : [{ market: BTC, size: d(size), entryPrice: d('100000'), liquidationPrice: null, leverage: 5 }];
  h.store.held = positions;
  h.venue.state = { ...h.venue.state, positions };
}

function runnerOf(h: Harness): WalletRunner {
  const sender = new OrderSender(h.deps, REF);
  const reconciler = new Reconciler(h.deps, REF);
  return new WalletRunner(
    REF,
    {
      send: () => eachOf(REF, 'send', [() => sender.sendCancels(), () => sender.sendPending()]),
      manage: () => Promise.resolve(false),
      reconcile: () => reconciler.run(),
    },
    () => true,
  );
}

const sentOf = (h: Harness): [string, string[]][] =>
  h.venue.sent.map((s) => [s.action.type as string, (s.action.orders ?? []) as string[]]);

describe('a stop at another price', () => {
  it('goes on first; the old one is taken off once the new one is there', async () => {
    const h = harness();
    held(h, '0.002');
    const old = h.store.add(stopSell('0.002', '95000', '94000'), resting('v-old'));
    const next = h.store.add(stopSell('0.002', '97000', '96000'), { replaces: old, mandateId: null });
    const on = book(h, [old]);
    const runner = runnerOf(h);
    runner.request('send');
    await runner.idle();

    expect(sentOf(h)).toEqual([
      ['order', [next]],
      ['cancel', [old]],
    ]);
    expect([...on]).toEqual([next]);
    runner.request('reconcile');
    await runner.idle();
    expect([h.store.status(old), h.store.status(next)]).toEqual(['cancelled', 'open']);
    expect(h.venue.sent).toHaveLength(2);
  });

  it('leaves the old one where it is when the venue refuses the new one', async () => {
    const h = harness();
    held(h, '0.002');
    const old = h.store.add(stopSell('0.002', '95000', '94000'), resting('v-old'));
    const next = h.store.add(stopSell('0.002', '97000', '96000'), { replaces: old, mandateId: null });
    book(h, [old]);
    h.venue.onSubmit = () => [{ status: 'rejected', reason: 'too many orders' }];
    const runner = runnerOf(h);
    runner.request('send');
    await runner.idle();
    expect(h.store.get(next).order).toMatchObject({ status: 'rejected', reason: 'too many orders' });
    expect(h.store.get(old)).toMatchObject({ order: { status: 'open' }, cancelRequested: false });
    expect(h.venue.sent).toHaveLength(1);
  });

  it('is taken off itself when the old one closed its part first', async () => {
    const h = harness();
    held(h, '0.002');
    const old = h.store.add(stopSell('0.001', '95000', '94000'), resting('v-old'));
    const next = h.store.add(stopSell('0.001', '97000', '96000'), { ...resting('v-next'), replaces: old });
    const on = book(h, [next]);
    held(h, '0.001');
    h.venue.fillList = [fill('f1', h.store.get(old), '0.001', later(1000))];
    h.at(later(2000));
    const runner = runnerOf(h);
    runner.request('reconcile');
    await runner.idle();
    expect(h.store.status(old)).toBe('filled');
    expect(sentOf(h)).toEqual([['cancel', [next]]]);
    expect(on.size).toBe(0);
  });
});

describe('a limit at another price', () => {
  /** An entry with its stop, moved: the old ones asked to be cancelled, the new ones waiting. */
  function moved(h: Harness) {
    const old = h.store.add(marketBuy('0.001', '95000', limit('95000')), {
      ...resting('v-old'),
      cancelRequested: true,
    });
    const next = h.store.add(marketBuy('0.001', '96000', limit('96000')), { replaces: old, mandateId: 'mandate-2' });
    const stop = h.store.add(stopSell('0.001', '90000', '89000'), { parentId: next, mandateId: 'mandate-2' });
    const profit = h.store.add(stopSell('0.0005', '110000', '100000'), { managedBy: next, mandateId: null });
    return { old, next, stop, profit };
  }

  it('waits until the old one is off, then leaves with its exits', async () => {
    const h = harness();
    const { old, next, stop, profit } = moved(h);
    const on = book(h, [old]);
    expect(await new OrderSender(h.deps, REF).sendPending()).toBe(false);
    expect([next, stop, profit].map((id) => h.store.status(id))).toEqual(['pending', 'pending', 'pending']);

    const runner = runnerOf(h);
    runner.request('send');
    await runner.idle();
    expect(sentOf(h)).toEqual([
      ['cancel', [old]],
      ['order', [next, stop]],
    ]);
    expect(h.signer.calls.at(-1)?.mandateId).toBe('mandate-2');
    expect([...on]).toEqual([next, stop]);
    expect(h.store.status(profit)).toBe('pending');
  });

  it('is dropped with its exits when the old one fills before it is off', async () => {
    const h = harness();
    const { old, next, stop, profit } = moved(h);
    const filled = { ...h.store.get(old).order, status: 'filled', filled: d('0.001') } as const;
    h.store.orders.set(old, { ...h.store.get(old), order: filled });
    const sender = new OrderSender(h.deps, REF);
    expect(await sender.sendPending()).toBe(false);
    expect(h.store.get(next).order).toMatchObject({
      status: 'cancelled',
      reason: 'the order it replaces filled first',
    });
    expect(h.store.status(stop)).toBe('cancelled');
    await sender.sendPending();
    expect(h.store.status(profit)).toBe('cancelled');
    expect(h.venue.sent).toEqual([]);
  });
});

describe('what leaves first', () => {
  it('sends the stops of a position before its take profits', async () => {
    const h = harness();
    h.venue.oneByOne = true;
    held(h, '0.002');
    const profit = h.store.add({ ...stopSell('0.001', '1', '1'), ...limit('110000') }, { mandateId: null });
    const stop = h.store.add(stopSell('0.001', '95000', '94000'), { mandateId: null });
    await new OrderSender(h.deps, REF).sendPending();
    expect(sentOf(h)).toEqual([
      ['order', [stop]],
      ['order', [profit]],
    ]);
  });

  it('sends the exits of an entry that filled: take profits and stops for the same coins', async () => {
    const h = harness();
    held(h, '0.002');
    const entry = h.store.add(marketBuy('0.002', '101000'), { order: { status: 'filled', filled: d('0.002') } });
    const waits = { managedBy: entry, mandateId: null };
    const profits = ['0.0014', '0.0006'].map((size) =>
      h.store.add({ ...stopSell(size, '1', '1'), ...limit('110000') }, waits),
    );
    // Half of the position: more than the take profits leave, for either may be the one that closes.
    const stop = h.store.add(stopSell('0.001', '95000', '94000'), waits);
    await new OrderSender(h.deps, REF).sendPending();
    expect(sentOf(h)).toEqual([['order', [stop, ...profits]]]);
    expect([stop, ...profits].map((id) => h.store.status(id))).toEqual(['open', 'open', 'open']);
  });
});
