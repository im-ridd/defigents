import {
  HYPERLIQUID_VENUE,
  IMPERIAL,
  IMPERIAL_VENUE,
  perpAssetId,
  type ChainId,
  type Instrument,
  type OpenVenueOrder,
  type OrderIntent,
  type VenueCancelRequest,
  type VenueFeatures,
  type VenueOrderRequest,
  type VenuePositionRecord,
} from '@defigents/core';
import { IMPERIAL_FEATURES } from '@defigents/imperial';
import { describe, expect, it } from 'vitest';
import { LiquidationGuardian } from '../src/guard.ts';
import { Reconciler } from '../src/reconciler.ts';
import { OrderSender } from '../src/sender.ts';
import { GRACE_MS, StopWatch } from '../src/stop-watch.ts';
import { TrailBoard } from '../src/trail-board.ts';
import { BTC_PERP, d, FakeVenue, harness, marketBuy, REF, stopSell, T0, type Harness } from './fakes.ts';

/**
 * The engine on a venue like Imperial (ADR 0057): one order opens a position and closing is closing all
 * of it, orders have no id of ours, an answer may say that nobody knows, a stop may trigger and close
 * nothing.
 */

const SOLANA = 'SysvarC1ock11111111111111111111111111111111';
const MARKET = perpAssetId(IMPERIAL, 'BTC');
const HERE = { venue: IMPERIAL, market: MARKET } as const;
const HELD: VenuePositionRecord = {
  market: MARKET,
  size: d('0.001'),
  entryPrice: d('100000'),
  liquidationPrice: null,
  leverage: 5,
};
const later = (ms: number): Date => new Date(T0.getTime() + ms);

class ImperialLike extends FakeVenue {
  override readonly venue: ChainId = IMPERIAL;
  override readonly features: VenueFeatures = IMPERIAL_FEATURES;
  override oneByOne = true;
  override settings: readonly string[] = [];
  override instrument: Instrument = { ...BTC_PERP, venue: IMPERIAL, market: MARKET };
  readonly asked: VenueOrderRequest[] = [];
  readonly cancels: VenueCancelRequest[] = [];

  override orderActions(orders: readonly VenueOrderRequest[], now: Date) {
    this.asked.push(...orders);
    return super.orderActions(orders, now);
  }

  override cancelActions(cancels: readonly VenueCancelRequest[], now: Date) {
    this.cancels.push(...cancels);
    return super.cancelActions(cancels, now);
  }
}

function setup() {
  const venue = new ImperialLike();
  const h = harness(venue, IMPERIAL_VENUE);
  const wallet = { ...REF, name: 'Trading', evmAddress: null, solanaAddress: SOLANA, paused: false };
  h.store.wallets.set(REF.walletId, wallet);
  return {
    ...h,
    venue,
    sender: new OrderSender(h.deps, REF),
    reconciler: new Reconciler(h.deps, REF),
    watch: new StopWatch(h.deps, REF),
  };
}

const buy = (size = '0.001'): OrderIntent => marketBuy(size, '101000', HERE);
const stop = (trigger = '95000'): OrderIntent => ({ ...stopSell('0.001', trigger, '90000'), ...HERE });
const hold = (h: Harness, ...positions: VenuePositionRecord[]): void => {
  h.store.held = positions;
  h.venue.state = { ...h.venue.state, positions };
};
/** Moves the clock, with the price the stream gives then. */
const at = (h: Harness, ms: number, price: string): void => {
  h.at(later(ms));
  h.prices.ticks([{ market: MARKET, kind: 'mark', price: d(price), at: later(ms) }]);
};

describe('OrderSender where one order opens a position', () => {
  it('sends the leverage with the order, and refuses a second position or a second entry on the market', async () => {
    const h = setup();
    h.store.add(buy(), { leverage: 5 });
    await h.sender.sendPending();
    expect(h.venue.asked.map((o) => o.leverage)).toEqual([5]);

    const second = h.store.add(buy(), { leverage: 5 });
    await h.sender.sendPending();
    expect(h.store.get(second).order).toMatchObject({
      status: 'rejected',
      reason: 'another order is already opening a position on this market',
    });

    const held = setup();
    hold(held, HELD);
    const entry = held.store.add(buy(), { leverage: 5 });
    const close = held.store.add({ ...buy(), side: 'sell', reduceOnly: true, type: stop().type });
    await held.sender.sendPending();
    expect(held.store.get(entry).order).toMatchObject({
      status: 'rejected',
      reason: 'a position is already open on this market',
    });
    expect(held.store.status(close)).toBe('open');
  });

  it("looks up an item the venue cannot tell about, and cancels by the venue's own id", async () => {
    const h = setup();
    hold(h, HELD);
    h.venue.onSubmit = () => [{ status: 'unknown' }];
    const exit = h.store.add(stop());
    await h.sender.sendPending();
    expect(h.store.status(exit)).toBe('unknown');

    h.venue.views.set(exit, { venueOrderId: 'order-1', status: 'open', reason: null });
    h.at(later(5000));
    await h.reconciler.run();
    expect(h.store.get(exit).order).toMatchObject({ status: 'open', venueOrderId: 'order-1' });

    h.venue.onSubmit = () => [{ status: 'done' }];
    await h.store.requestCancels(REF, [exit]);
    await h.sender.sendCancels();
    expect(h.venue.cancels).toMatchObject([{ orderId: exit, venueOrderId: 'order-1' }]);
  });
});

describe('Reconciler where an order at market is told only by its trade', () => {
  it.each([
    ['0.001', '0.001'],
    ['0.00098', '0.00098'],
    ['0.00102', '0.001'],
  ])('gives a trade of %s to the order of 0.001, as soon as the lookup tells its id', async (coins, filled) => {
    const h = setup();
    h.venue.onSubmit = () => {
      throw new Error('timeout');
    };
    const entry = h.store.add(buy(), { leverage: 5 });
    await h.sender.sendPending();
    hold(h, HELD);
    h.at(later(20_000));
    const trade = {
      id: 'f-1',
      market: MARKET,
      side: 'buy',
      size: d(coins),
      price: d('100000'),
      fee: d('0.05'),
      at: later(15_000),
      orderId: undefined,
      venueOrderId: 'tx-1',
      kind: 'trade',
      closedPnl: d('0'),
    } as const;
    h.venue.fillList = [trade];
    h.venue.views.set(entry, { venueOrderId: 'tx-1', status: 'filled', reason: null });

    await h.reconciler.run();

    expect(h.store.get(entry).order).toMatchObject({ status: 'filled', filled, venueOrderId: 'tx-1' });
    expect(h.store.fillOwners.get('f-1')).toBe(entry);
    expect(h.store.foreign).toEqual([]);
  });
});

describe('LiquidationGuardian where a position is closed whole', () => {
  it('closes all of it', async () => {
    const h = setup();
    hold(h, { ...HELD, size: d('0.01'), entryPrice: d('120000'), liquidationPrice: d('98000') });
    expect(await new LiquidationGuardian(h.deps, REF).run()).toBe(true);
    expect(h.store.byOrigin('guard').map((o) => o.order.intent.size)).toEqual(['0.01']);
  });
});

describe('StopWatch with a trailing stop the venue moves (ADR 0058)', () => {
  const TRAIL: OrderIntent = {
    ...stop(),
    type: { kind: 'trailing', distance: { unit: 'price', value: d('1000') }, activationPrice: null },
  };

  it.each([
    ['Imperial', new ImperialLike(), IMPERIAL_VENUE],
    ['a venue whose own stops are sure', new FakeVenue(), HYPERLIQUID_VENUE],
  ] as const)('closes past the level told, and only that one, on %s', async (_name, venue, info) => {
    const h = harness(venue, info);
    const { market } = venue.instrument;
    const trails = new TrailBoard();
    const watch = new StopWatch(h.deps, REF, trails);
    h.store.wallets.set(REF.walletId, {
      ...REF,
      name: 'Trading',
      evmAddress: SOLANA,
      solanaAddress: SOLANA,
      paused: false,
    });
    h.store.held = [{ ...HELD, market }];
    h.venue.state = { ...h.venue.state, positions: h.store.held };
    const id = h.store.add(
      { ...TRAIL, venue: venue.venue, market },
      {
        order: { status: 'open', venueOrderId: 'trail-1' },
        submittedAt: T0,
      },
    );
    const mark = (ms: number, value: string): void => {
      h.at(later(ms));
      h.prices.ticks([{ market, kind: 'mark', price: d(value), at: later(ms) }]);
    };
    const told = (level: string | null): void => {
      const trail = { level: level === null ? null : d(level), best: level === null ? null : d('100000') };
      trails.read([{ venueOrderId: 'trail-1', trail } as OpenVenueOrder]);
    };
    // Not told yet, then told that it does not follow: nothing to compare with.
    mark(0, '90000');
    await watch.run();
    told(null);
    mark(GRACE_MS + 2000, '90000');
    expect(await watch.run()).toBe(false);

    told('99000');
    mark(60_000, '98900');
    await watch.run();
    mark(60_000 + GRACE_MS + 2000, '98900');
    expect(await watch.run()).toBe(true);
    expect(h.store.missedStops).toMatchObject([{ trigger: '99000', stopId: id }]);
    expect(h.store.byOrigin('guard')).toHaveLength(1);
  });
});

describe('StopWatch', () => {
  function withStop() {
    const h = setup();
    hold(h, HELD);
    const id = h.store.add(stop(), { order: { status: 'open', venueOrderId: 'order-1' }, submittedAt: T0 });
    return { h, id };
  }
  const closed = (h: Harness) => h.store.byOrigin('guard').map((o) => o.order.intent);

  it('closes at market what a stop left open, once the venue had its time', async () => {
    const { h, id } = withStop();
    at(h, 0, '96000');
    expect(await h.watch.run()).toBe(false);
    at(h, 10_000, '94900');
    await h.watch.run();
    at(h, 10_000 + GRACE_MS - 1, '94000');
    expect(await h.watch.run()).toBe(false);
    at(h, 10_000 + GRACE_MS + 2000, '94000');
    expect(await h.watch.run()).toBe(true);
    expect(closed(h)).toMatchObject([{ side: 'sell', size: '0.001', reduceOnly: true, type: { kind: 'market' } }]);
    expect(h.store.missedStops).toMatchObject([
      { venue: 'Imperial', market: 'BTC', side: 'long', trigger: '95000', again: false, stopId: id },
    ]);
  });

  it('starts again when the price comes back, and does nothing on an old price', async () => {
    const { h } = withStop();
    at(h, 0, '94900');
    await h.watch.run();
    at(h, 20_000, '95100');
    await h.watch.run();
    at(h, 40_000, '94900');
    await h.watch.run();
    at(h, 60_000, '94900');
    expect(await h.watch.run()).toBe(false);
    expect(closed(h)).toEqual([]);
  });

  it('acts on a stop the venue took off after its price was reached, wherever the price is now', async () => {
    const { h, id } = withStop();
    at(h, 0, '94900');
    await h.watch.run();
    const stored = h.store.get(id);
    await h.store.saveOrders(REF, [{ ...stored.order, status: 'cancelled', reason: 'nothing was traded' }]);
    at(h, 5000, '95500');
    expect(await h.watch.run()).toBe(false);
    at(h, 5000 + GRACE_MS, '95500');
    expect(await h.watch.run()).toBe(true);
  });

  it('tries again when the close did not work either, and says so', async () => {
    const { h } = withStop();
    at(h, 0, '94900');
    await h.watch.run();
    at(h, GRACE_MS, '94900');
    await h.watch.run();
    const [close] = h.store.byOrigin('guard');
    at(h, 2 * GRACE_MS, '94900');
    // It is still on its way.
    expect(await h.watch.run()).toBe(false);
    if (close) await h.store.saveOrders(REF, [{ ...close.order, status: 'rejected', reason: 'no price' }]);
    at(h, 2 * GRACE_MS + 2000, '94900');
    expect(await h.watch.run()).toBe(true);
    expect(h.store.missedStops.map((n) => n.again)).toEqual([false, true]);
  });

  it('leaves alone a position that is gone, another one of the market, and a stop taken off by the user', async () => {
    const gone = withStop().h;
    at(gone, 0, '94900');
    await gone.watch.run();
    // The account knows before the last reconciliation did.
    gone.venue.state = { ...gone.venue.state, positions: [] };
    at(gone, GRACE_MS, '94900');
    expect(await gone.watch.run()).toBe(false);

    const other = withStop().h;
    at(other, 0, '94900');
    await other.watch.run();
    hold(other, { ...HELD, entryPrice: d('94950') });
    at(other, GRACE_MS, '94900');
    expect(await other.watch.run()).toBe(false);

    const { h, id } = withStop();
    at(h, 0, '94900');
    await h.watch.run();
    await h.store.requestCancels(REF, [id]);
    at(h, GRACE_MS, '94900');
    expect(await h.watch.run()).toBe(false);
  });
});
