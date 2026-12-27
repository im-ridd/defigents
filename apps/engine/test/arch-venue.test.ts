import {
  ARCH,
  ARCH_VENUE,
  perpAssetId,
  VenueRefusedError,
  type ChainId,
  type Instrument,
  type OpenVenueOrder,
  type OrderIntent,
  type SignedVenueAction,
  type UnsignedVenueAction,
  type VenueFeatures,
  type VenueFillRecord,
  type VenueOrderRequest,
} from '@defigents/core';
import { ARCH_FEATURES } from '@defigents/arch';
import { describe, expect, it } from 'vitest';
import { Reconciler } from '../src/reconciler.ts';
import { OrderSender } from '../src/sender.ts';
import { BTC_PERP, d, FakeVenue, harness, marketBuy, REF, stopSell, T0, type Harness } from './fakes.ts';

/**
 * The engine on Arch (ADR 0060): the signer picks the number of an order, which is all there is to know
 * it by until it rests on the exchange; its exits get an id of their own when it fills.
 */

const MARKET = perpAssetId(ARCH, 'BTC');
const HERE = { venue: ARCH, market: MARKET } as const;
const HELD = { market: MARKET, size: d('0.001'), entryPrice: d('100000'), liquidationPrice: null, leverage: 5 };
const later = (ms: number): Date => new Date(T0.getTime() + ms);

class ArchLike extends FakeVenue {
  override readonly venue: ChainId = ARCH;
  override readonly features: VenueFeatures = ARCH_FEATURES;
  override oneByOne = true;
  override settings = [];
  override instrument: Instrument = { ...BTC_PERP, venue: ARCH, market: MARKET };
  readonly requests: VenueOrderRequest[] = [];

  override orderActions(orders: readonly VenueOrderRequest[], now: Date): readonly UnsignedVenueAction[] {
    this.requests.push(...orders);
    return super
      .orderActions(orders, now)
      .map((a) => ({ ...a, expiresAt: null, arrivesBy: new Date(now.getTime() + 60_000) }));
  }

  sentAs({ unsigned, nonce }: SignedVenueAction): readonly string[] {
    const own = `n${String(nonce)}`;
    return [own, `${own}:tp`, `${own}:sl`].slice(0, unsigned.orderIds.length);
  }
}

function setup() {
  const venue = new ArchLike();
  const h = harness(venue, ARCH_VENUE);
  h.store.wallets.set(REF.walletId, {
    ...REF,
    ...{ name: 'Trading', evmAddress: null, solanaAddress: null, archAddress: 'a'.repeat(64), paused: false },
  });
  return { ...h, venue, sender: new OrderSender(h.deps, REF), reconciler: new Reconciler(h.deps, REF) };
}

const buy: OrderIntent = marketBuy('0.001', '101000', HERE);
const limit: OrderIntent = { ...buy, type: { kind: 'limit', price: d('99000'), timeInForce: 'gtc' } };
const stop: OrderIntent = { ...stopSell('0.001', '95000', '90000'), ...HERE };
const target: OrderIntent = {
  ...stop,
  type: { kind: 'trigger', trigger: 'take-profit', triggerPrice: d('110000'), worstPrice: d('104500') },
};
const orderOf = (h: Harness, id: string) => h.store.get(id).order;

/** What the exchange lists: it knows no id of ours. */
function listed(venueOrderId: string, sentAs: string, reduceOnly: boolean): OpenVenueOrder {
  return {
    ...{ venueOrderId, sentAs, status: 'open', reason: null, market: MARKET, orderId: undefined, reduceOnly },
    ...{ side: reduceOnly ? 'sell' : 'buy', size: d('0.001'), remaining: d('0.001'), price: d('95000') },
    placedAt: T0,
  };
}
const traded = (id: string, side: 'buy' | 'sell', at: Date, names: Partial<VenueFillRecord>): VenueFillRecord => ({
  ...{ id, market: MARKET, side, size: d('0.001'), price: d('100000'), fee: d('0.05'), at, kind: 'trade' },
  ...{ venueOrderId: `fill:${id}`, orderId: undefined, closedPnl: d('0') },
  ...names,
});

describe('orders on Arch', () => {
  it('writes the number of an order before it leaves, and finds it with that when no answer comes', async () => {
    const h = setup();
    const id = h.store.add(buy, { leverage: 5 });
    h.venue.onSubmit = () => {
      expect(orderOf(h, id)).toMatchObject({ status: 'submitted', sentAs: 'n1', sendBy: later(60_000) });
      throw new Error('no answer');
    };
    await h.sender.sendPending();
    expect(orderOf(h, id)).toMatchObject({ status: 'unknown', venueOrderId: null, sentAs: 'n1' });

    h.venue.fillList = [traded('7', 'buy', later(500), { venueOrderId: 'n1', sentAs: 'n1' })];
    h.venue.state = { ...h.venue.state, positions: [HELD] };
    h.at(later(1000));
    await h.reconciler.run();
    expect(orderOf(h, id)).toMatchObject({ status: 'filled', filled: '0.001' });
    expect(h.store.foreign).toEqual([]);
  });

  it('never sends again an order without an answer, and pauses the wallet when nobody finds it', async () => {
    const h = setup();
    const id = h.store.add(buy, { leverage: 5 });
    h.venue.onSubmit = () => {
      throw new Error('no answer');
    };
    await h.sender.sendPending();
    h.at(later(100_000));
    await h.reconciler.run();
    expect(orderOf(h, id).status).toBe('unknown');
    h.at(later(121_000));
    await h.reconciler.run();
    expect(orderOf(h, id).status).toBe('expired');
    expect(h.store.unanswered).toHaveLength(1);
    expect(h.venue.sent).toHaveLength(1);
  });

  it('follows a limit order and its exits, from their number to their ids', async () => {
    const h = setup();
    const entry = h.store.add(limit, { leverage: 5 });
    const profit = h.store.add(target, { parentId: entry });
    const loss = h.store.add(stop, { parentId: entry });
    h.venue.onSubmit = () => [{ status: 'open', venueOrderId: '41' }, { status: 'waiting' }, { status: 'waiting' }];
    await h.sender.sendPending();
    h.venue.open = [listed('41', 'n1', false), listed('n1:tp', 'n1:tp', true), listed('n1:sl', 'n1:sl', true)];
    await h.reconciler.run();
    expect([entry, profit, loss].map((id) => orderOf(h, id).venueOrderId)).toEqual(['41', 'n1:tp', 'n1:sl']);

    // It fills: the exits are placed, each under an id of its own.
    h.venue.open = [listed('42', 'n1:tp', true), listed('43', 'n1:sl', true)];
    h.venue.fillList = [traded('7', 'buy', later(500), { venueOrderId: '41', sentAs: 'n1' })];
    h.venue.state = { ...h.venue.state, positions: [HELD] };
    h.at(later(1000));
    await h.reconciler.run();
    expect(orderOf(h, entry).status).toBe('filled');
    expect([profit, loss].map((id) => orderOf(h, id))).toMatchObject([
      { status: 'open', venueOrderId: '42' },
      { status: 'open', venueOrderId: '43' },
    ]);

    // The stop sells it, and the exchange tells the trade by the id alone.
    h.venue.open = [];
    h.venue.fillList = [...h.venue.fillList, traded('8', 'sell', later(2000), { venueOrderId: '43' })];
    h.venue.views.set(profit, { venueOrderId: '42', status: 'cancelled', reason: 'nothing was left to close' });
    h.venue.state = { ...h.venue.state, positions: [] };
    h.at(later(3000));
    await h.reconciler.run();
    expect(orderOf(h, loss).status).toBe('filled');
    expect(orderOf(h, profit).status).toBe('cancelled');
    expect(h.store.foreign).toEqual([]);
  });

  it('knows its own old trades after the exchange has forgotten whose they were', async () => {
    const h = setup();
    const id = h.store.add(buy, { leverage: 5 });
    h.venue.onSubmit = () => [{ status: 'filled', venueOrderId: 'n1' }];
    await h.sender.sendPending();
    h.venue.fillList = [traded('7', 'buy', later(500), { venueOrderId: 'n1', sentAs: 'n1' })];
    h.venue.state = { ...h.venue.state, positions: [HELD] };
    await h.reconciler.run();
    expect(orderOf(h, id).status).toBe('filled');
    // Read again within the two minutes before the last one seen.
    h.venue.fillList = [traded('7', 'buy', later(500), {})];
    h.at(later(5000));
    await h.reconciler.run();
    expect(h.store.foreign).toEqual([]);
    // One that was never ours still stops the wallet.
    h.venue.fillList = [traded('9', 'buy', later(4000), {})];
    await h.reconciler.run();
    expect(h.store.foreign).toHaveLength(1);
  });

  it('asks a short life only for the stops of the exits it manages itself', async () => {
    const h = setup();
    const managed = h.store.addManaged(
      { ...stop, type: { kind: 'trailing', distance: { unit: 'bps', value: 200 }, activationPrice: null } },
      {
        order: { status: 'open' },
      },
    );
    h.store.add(stop, { managedBy: managed });
    h.store.add(target);
    h.venue.state = { ...h.venue.state, positions: [HELD] };
    await h.sender.sendPending();
    expect(
      h.venue.requests.map((r) => [r.intent.type.kind === 'trigger' && r.intent.type.trigger, r.renewable]),
    ).toEqual([
      ['stop', true],
      ['take-profit', false],
    ]);
  });

  it('tells the refusal of the exchange, and sends nothing again', async () => {
    const h = setup();
    const id = h.store.add(buy, { leverage: 5 });
    h.venue.onSubmit = () => {
      throw new VenueRefusedError('rejected', 'the price is past the limit');
    };
    await h.sender.sendPending();
    expect(orderOf(h, id)).toMatchObject({ status: 'rejected', reason: 'the price is past the limit' });
  });
});
