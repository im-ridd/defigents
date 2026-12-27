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
import { sizeToClose } from '../src/unserved.ts';
import { BTC_PERP, d, FakeVenue, harness, marketBuy, REF, stopSell, T0, type Harness } from './fakes.ts';

/**
 * The engine on a venue like Imperial (ADR 0057): an order against a position would open a second one,
 * orders have no id of ours, an answer may say that nobody knows, a stop may trigger and close nothing.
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
  const wallet = { ...REF, name: 'Trading', evmAddress: null, solanaAddress: SOLANA, archAddress: null, paused: false };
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
const sell = (): OrderIntent => ({ ...buy(), side: 'sell', type: { kind: 'market', worstPrice: d('99000') } });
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

describe('OrderSender where an order against a position opens a second one', () => {
  it('sends the leverage with the order, adds to a position, and refuses the other way', async () => {
    const h = setup();
    h.store.add(buy(), { leverage: 5 });
    await h.sender.sendPending();
    expect(h.venue.asked.map((o) => o.leverage)).toEqual([5]);

    const second = h.store.add(buy(), { leverage: 10 });
    const against = h.store.add(sell(), { leverage: 5 });
    await h.sender.sendPending();
    expect(h.store.status(second)).toBe('open');
    expect(h.venue.asked.map((o) => o.leverage)).toEqual([5, 10]);
    const refused = { status: 'rejected', reason: 'it would open a second position on this market, against yours' };
    expect(h.store.get(against).order).toMatchObject(refused);

    const held = setup();
    hold(held, HELD);
    const adding = held.store.add(buy(), { leverage: 5 });
    const other = held.store.add(sell(), { leverage: 5 });
    const close = held.store.add({ ...stop(), size: d('0.0005') });
    await held.sender.sendPending();
    expect(held.store.status(adding)).toBe('open');
    expect(held.store.get(other).order).toMatchObject(refused);
    expect(held.store.status(close)).toBe('open');
  });

  it('waits for the answer to an entry before another one like it leaves', async () => {
    const h = setup();
    h.venue.onSubmit = () => {
      throw new Error('timeout');
    };
    const lost = h.store.add(buy(), { leverage: 5 });
    await h.sender.sendPending();
    expect(h.store.status(lost)).toBe('unknown');
    const next = h.store.add(buy(), { leverage: 5 });
    await h.sender.sendPending();
    expect(h.store.get(next).order).toMatchObject({
      status: 'rejected',
      reason: 'the order before it on this market has no answer yet',
    });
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

describe('Reconciler with two orders that look the same', () => {
  it('looks one up without the ids of the others', async () => {
    const h = setup();
    hold(h, HELD);
    const [known, lost] = ['order-1', null].map((venueOrderId) =>
      h.store.add(
        { ...buy(), type: { kind: 'limit', price: d('90000'), timeInForce: 'gtc' } },
        { leverage: 5, order: { status: venueOrderId === null ? 'unknown' : 'open', venueOrderId }, submittedAt: T0 },
      ),
    );
    const asked = new Map<string, readonly string[]>();
    h.venue.findOrder = (_account, { id, taken }) => {
      asked.set(id, [...(taken ?? [])]);
      return Promise.resolve(null);
    };
    h.at(later(5000));
    await h.reconciler.run();
    expect(asked.get(lost ?? '')).toEqual(['order-1']);
    expect(asked.get(known ?? '')).toEqual([]);
  });
});

describe('LiquidationGuardian on it', () => {
  it('closes the share asked, as elsewhere', async () => {
    const h = setup();
    hold(h, { ...HELD, size: d('0.01'), entryPrice: d('120000'), liquidationPrice: d('98000') });
    expect(await new LiquidationGuardian(h.deps, REF).run()).toBe(true);
    expect(h.store.byOrigin('guard').map((o) => o.order.intent.size)).toEqual(['0.0025']);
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
      archAddress: null,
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

describe('StopWatch with a trailing stop for a part of the position (2026-12-27, a real one)', () => {
  const MARKET_HERE = new FakeVenue().instrument.market;
  /** A long of 0.00175, a trailing stop for 0.00051 of it, and the price past its level for the time it has. */
  async function pastLevel(managed = false) {
    const venue = new FakeVenue();
    const h = harness(venue, HYPERLIQUID_VENUE);
    const trails = new TrailBoard();
    const watch = new StopWatch(h.deps, REF, trails);
    h.store.wallets.set(REF.walletId, {
      ...REF,
      name: 'T',
      evmAddress: SOLANA,
      solanaAddress: null,
      archAddress: null,
      paused: false,
    });
    const position = { ...HELD, market: MARKET_HERE, size: d('0.00175') };
    const holdSize = (size: string): void => {
      h.venue.state = { ...h.venue.state, positions: [{ ...position, size: d(size) }] };
    };
    h.store.held = [position];
    holdSize('0.00175');
    const intent: OrderIntent = {
      ...stopSell('0.00051', '99000', '95000'),
      type: { kind: 'trailing', distance: { unit: 'bps', value: 20 }, activationPrice: null },
    };
    const exit = managed ? h.store.add(intent, { order: { execution: 'synthetic', status: 'open' } }) : null;
    const id = h.store.add(intent, {
      order: { status: 'open', venueOrderId: 'trail-1' },
      submittedAt: T0,
      managedBy: exit,
    });
    trails.read([{ venueOrderId: 'trail-1', trail: { level: d('99000'), best: d('99200') } } as OpenVenueOrder]);
    const look = (ms: number): Promise<boolean> => {
      h.at(later(ms));
      h.prices.ticks([{ market: MARKET_HERE, kind: 'mark', price: d('98900'), at: later(ms) }]);
      return watch.run();
    };
    const traded = (venueOrderId: string, size: string, orderId?: string): void => {
      h.venue.fillList.push({
        id: `fill-${String(h.venue.fillList.length)}`,
        market: MARKET_HERE,
        side: 'sell',
        price: d('98900'),
        size: d(size),
        fee: d('0'),
        at: later(1000),
        orderId,
        venueOrderId,
        kind: 'trade',
        closedPnl: d('0'),
      });
    };
    await look(0);
    return { h, id, exit, look, traded, holdSize };
  }
  const sizes = (h: Harness): string[] => h.store.byOrigin('guard').map((o) => o.order.intent.size);

  it('leaves the rest alone when the stop closed its part, though our own state does not know yet', async () => {
    const { h, id, look, holdSize } = await pastLevel();
    holdSize('0.00124');
    h.venue.views.set(id, { venueOrderId: 'trail-1', status: 'filled', reason: null });
    expect(await look(GRACE_MS)).toBe(false);
    expect(await look(3 * GRACE_MS)).toBe(false);
    expect(sizes(h)).toEqual([]);
    expect(h.store.missedStops).toEqual([]);
    expect(h.venue.lookups).toEqual([id]);
    expect(h.store.get(id).cancelRequested).toBe(false);
  });

  it('closes only the part of a stop that did nothing, once, then takes it off', async () => {
    const { h, id, exit, look, traded, holdSize } = await pastLevel(true);
    expect(await look(GRACE_MS)).toBe(true);
    expect(sizes(h)).toEqual(['0.00051']);
    const [close] = h.store.byOrigin('guard');
    if (!close || exit === null) throw new Error('no close');
    await h.store.saveOrders(REF, [{ ...close.order, status: 'filled', venueOrderId: 'close-1' }]);
    traded('close-1', '0.00051', close.order.id);
    holdSize('0.00124');
    // The stop still rests past its price: it must not take what was never its own.
    expect(await look(2 * GRACE_MS)).toBe(true);
    expect(sizes(h)).toEqual(['0.00051']);
    expect(h.store.get(exit).cancelRequested).toBe(true);
    expect(h.store.get(id).cancelRequested).toBe(false);
    expect(h.store.missedStops).toMatchObject([{ size: '0.00051', trigger: '99000', again: false }]);
  });

  it('closes what is missing of a stop filled in part, told under the id it goes on with', async () => {
    const { h, id, look, traded, holdSize } = await pastLevel();
    h.venue.views.set(id, { venueOrderId: 'trail-1', status: 'cancelled', reason: 'part', successorId: 'fired-1' });
    traded('fired-1', '0.00031');
    traded('someone-else', '0.0001');
    holdSize('0.00134');
    expect(await look(GRACE_MS)).toBe(true);
    expect(sizes(h)).toEqual(['0.0002']);
  });

  it('counts what the engine closed itself in the place of a stop the venue dropped', async () => {
    const { h, id, exit, look, traded, holdSize } = await pastLevel(true);
    h.venue.views.set(id, { venueOrderId: 'trail-1', status: 'cancelled', reason: 'dropped' });
    const own = h.store.add(stopSell('0.00051', '99000', '95000'), {
      order: { status: 'filled', venueOrderId: 'own-1' },
      managedBy: exit,
    });
    traded('own-1', '0.00051', own);
    holdSize('0.00124');
    expect(await look(GRACE_MS)).toBe(false);
    expect(sizes(h)).toEqual([]);
  });
});

describe('sizeToClose', () => {
  const size = (missing: string, held = '-0.00175'): string | null =>
    sizeToClose(BTC_PERP, d(held), d(missing), d('50000'));

  it('closes what is missing, never more than is held', () => {
    expect(size('0.00051')).toBe('0.00051');
    expect(size('0.01')).toBe('0.00175');
    expect(size('0')).toBeNull();
    expect(size('0.001', '0')).toBeNull();
  });

  it("raises a part under the venue's smallest order to it, and leaves mere rounding alone", () => {
    // 10 USDC at 50,000 are 0.0002.
    expect(size('0.00018')).toBe('0.0002');
    expect(size('0.00018', '0.00019')).toBe('0.00019');
    expect(size('0.00001')).toBeNull();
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
