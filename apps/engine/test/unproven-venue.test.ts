import {
  NEVER_ARRIVED,
  PACIFICA,
  PACIFICA_VENUE,
  perpAssetId,
  VenueRefusedError,
  type ChainId,
  type Instrument,
  type OpenVenueOrder,
  type OrderIntent,
  type VenueFeatures,
  type VenueFillRecord,
} from '@defigents/core';
import { PACIFICA_FEATURES } from '@defigents/pacifica';
import { describe, expect, it } from 'vitest';
import { Reconciler } from '../src/reconciler.ts';
import { OrderSender } from '../src/sender.ts';
import { BTC_PERP, d, FakeVenue, harness, marketBuy, orderId, REF, stopSell, T0, type Harness } from './fakes.ts';

/**
 * The engine on a venue like Pacifica on its first day (ADR 0051): one order per action, stops that go
 * on under another id when they trigger, exits the venue does not end, a lookup nobody has proven yet.
 */

const SOLANA = 'SysvarC1ock11111111111111111111111111111111';
const MARKET = perpAssetId(PACIFICA, 'BTC');
const HERE = { venue: PACIFICA, market: MARKET } as const;
const later = (ms: number): Date => new Date(T0.getTime() + ms);
const HELD = { market: MARKET, size: d('0.001'), entryPrice: d('100000'), liquidationPrice: null, leverage: 5 };

class PacificaLike extends FakeVenue {
  override readonly venue: ChainId = PACIFICA;
  override readonly features: VenueFeatures = { ...PACIFICA_FEATURES, provenLookup: false };
  override oneByOne = true;
  override instrument: Instrument = { ...BTC_PERP, venue: PACIFICA, market: MARKET };
}

function setup(): Harness & { readonly sender: OrderSender; readonly reconciler: Reconciler } {
  const h = harness(new PacificaLike(), PACIFICA_VENUE);
  h.store.wallets.set(REF.walletId, {
    ...REF,
    name: 'Trading',
    evmAddress: null,
    solanaAddress: SOLANA,
    archAddress: null,
    paused: false,
  });
  return { ...h, sender: new OrderSender(h.deps, REF), reconciler: new Reconciler(h.deps, REF) };
}

const buy = (size = '0.001'): OrderIntent => marketBuy(size, '101000', HERE);
const stop = (size = '0.001', trigger = '95000'): OrderIntent => ({ ...stopSell(size, trigger, '90000'), ...HERE });
const hold = (h: Harness, ...positions: (typeof HELD)[]): void => {
  h.venue.state = { ...h.venue.state, positions };
};
const paused = (h: Harness): boolean | undefined => h.store.wallets.get(REF.walletId)?.paused;

/** An order of the wallet as the venue lists it. */
function listed(h: Harness, id: string, changes: Partial<OpenVenueOrder> = {}): OpenVenueOrder {
  const { order } = h.store.get(id);
  return {
    venueOrderId: order.venueOrderId ?? 'v-1',
    status: 'open',
    reason: null,
    market: MARKET,
    side: order.intent.side,
    orderId: id,
    size: order.intent.size,
    remaining: order.intent.size,
    price: d('95000'),
    reduceOnly: order.intent.reduceOnly,
    placedAt: T0,
    ...changes,
  };
}

/** A sale of the wallet's account that carries no id of ours, as a triggered stop's does. */
const sale = (venueOrderId: string, at: Date): VenueFillRecord => ({
  id: `f-${venueOrderId}`,
  market: MARKET,
  side: 'sell',
  size: d('0.001'),
  price: d('94900'),
  fee: d('0.05'),
  at,
  orderId: undefined,
  venueOrderId,
  kind: 'trade',
  closedPnl: d('-5.1'),
});

describe('OrderSender where each order is an action', () => {
  it('sends an entry with its stop together, every other order on its own, and stops first', async () => {
    const h = setup();
    hold(h, HELD);
    const entry = h.store.add(buy());
    const attached = h.store.add(stop(), { parentId: entry, mandateId: null });
    const filled = h.store.add(buy(), { order: { status: 'filled', filled: d('0.001') } });
    const first = h.store.add(stop('0.0004'), { managedBy: filled });
    const second = h.store.add(stop('0.0006'), { managedBy: filled });

    expect(await h.sender.sendPending()).toBe(true);

    expect(h.signer.calls.map((c) => c.unsigned.orderIds)).toEqual([[first], [second], [entry, attached]]);
    expect([entry, first, second].map((id) => h.store.status(id))).toEqual(['open', 'open', 'open']);
  });

  it('one order refused by the venue does not stop the others', async () => {
    const h = setup();
    hold(h, HELD);
    const filled = h.store.add(buy(), { order: { status: 'filled', filled: d('0.001') } });
    const first = h.store.add(stop('0.0004'), { managedBy: filled });
    const second = h.store.add(stop('0.0006'), { managedBy: filled });
    h.venue.onSubmit = ({ unsigned }) => {
      if (unsigned.orderIds[0] === first) throw new VenueRefusedError('rejected', 'Too many stop orders');
      return [{ status: 'open', venueOrderId: '12' }];
    };

    await h.sender.sendPending();

    expect(h.store.get(first).order).toMatchObject({ status: 'rejected', reason: 'Too many stop orders' });
    expect(h.store.get(second).order).toMatchObject({ status: 'open', venueOrderId: '12' });
  });

  it('sets the margin mode and the leverage in turn, or nothing when they are already so', async () => {
    const h = setup();
    h.venue.settings = ['update_margin_mode', 'update_leverage'];
    h.store.add(buy(), { leverage: 5 });
    await h.sender.sendPending();
    expect(h.venue.sent.map((s) => s.action.type)).toEqual(['update_margin_mode', 'update_leverage', 'order']);

    h.venue.settings = [];
    h.venue.sent.length = 0;
    h.store.add(buy(), { leverage: 5 });
    await h.sender.sendPending();
    expect(h.venue.sent.map((s) => s.action.type)).toEqual(['order']);
  });

  it('does not open where the market can only be closed, and does close there', async () => {
    const h = setup();
    hold(h, HELD);
    h.venue.instrument = { ...h.venue.instrument, closeOnly: 'This market trades too little' };
    const opening = h.store.add(buy());
    const closing = h.store.add(stop());

    await h.sender.sendPending();

    expect(h.store.get(opening).order).toMatchObject({
      status: 'rejected',
      reason: 'This market trades too little',
    });
    expect(h.store.status(closing)).toBe('open');
  });

  it('cancels one order at a time, and goes on when one cancel fails', async () => {
    const h = setup();
    const ids = [stop(), stop('0.001', '94000')].map((intent) =>
      h.store.add(intent, { cancelRequested: true, order: { status: 'open', venueOrderId: orderId() } }),
    );
    h.venue.onSubmit = ({ unsigned }) => {
      if (unsigned.orderIds[0] === ids[0]) throw new Error('timeout');
      return [{ status: 'done' }];
    };

    expect(await h.sender.sendCancels()).toBe(true);

    expect(h.venue.sent.map((s) => s.unsigned.orderIds)).toEqual(ids.map((id) => [id]));
  });
});

describe('Reconciler where a triggered stop gets another id', () => {
  function withStop() {
    const h = setup();
    hold(h, HELD);
    const id = h.store.add(stop(), { order: { status: 'open', venueOrderId: '500' }, submittedAt: T0 });
    return { h, id };
  }

  it('gives the sale to the stop it came from, without pausing the wallet', async () => {
    const { h, id } = withStop();
    hold(h);
    h.at(later(5000));
    h.venue.fillList = [sale('501', later(4000))];
    h.venue.views.set(id, { venueOrderId: '500', status: 'filled', reason: null, successorId: '501' });

    await h.reconciler.run();

    expect(h.store.get(id).order).toMatchObject({ status: 'filled', venueOrderId: '501' });
    expect(h.store.fillOwners.get('f-501')).toBe(id);
    expect(h.store.foreign).toEqual([]);
    expect(paused(h)).toBe(false);
  });

  it('waits for a sale nobody knows while a stop may be behind it, then calls it foreign', async () => {
    const { h, id } = withStop();
    h.at(later(5000));
    h.venue.open = [listed(h, id)];
    h.venue.fillList = [sale('900', later(4000))];
    h.venue.views.set(id, { venueOrderId: '500', status: 'open', reason: null });

    await h.reconciler.run();
    expect([h.store.foreign.length, paused(h)]).toEqual([0, false]);
    expect(h.store.fillOwners.has('f-900')).toBe(false);

    h.at(later(4000 + 46_000));
    await h.reconciler.run();
    expect(h.store.foreign).toMatchObject([{ orders: 0, trades: 1, venueName: 'Pacifica' }]);
    expect(paused(h)).toBe(true);
    expect(h.store.status(id)).toBe('open');
  });
});

describe('Reconciler where the lookup is not proven', () => {
  function unanswered(h: ReturnType<typeof setup>) {
    h.venue.onSubmit = () => {
      throw new Error('timeout');
    };
    const entry = h.store.add(buy());
    const exit = h.store.add(stop(), { parentId: entry, mandateId: null });
    return { entry, exit };
  }

  it('stops the wallet and tells once about an order nobody finds, a minute after it could arrive', async () => {
    const h = setup();
    const { entry, exit } = unanswered(h);
    await h.sender.sendPending();
    expect([h.store.status(entry), h.venue.sent.length]).toEqual(['unknown', 1]);

    // Its window is over, but it may still show up in the venue's history.
    h.at(later(60_000));
    await h.reconciler.run();
    expect([h.store.status(entry), h.store.unanswered.length]).toEqual(['unknown', 0]);

    h.at(later(20_000 + 60_000 + 1));
    await h.reconciler.run();
    await h.reconciler.run();
    expect(h.store.get(entry).order).toMatchObject({ status: 'expired', reason: NEVER_ARRIVED });
    expect(h.store.status(exit)).toBe('expired');
    expect(h.store.unanswered).toMatchObject([{ order: { id: entry }, symbol: 'BTC', venueName: 'Pacifica' }]);
    expect(paused(h)).toBe(true);

    // Never sent again.
    expect(await h.sender.sendPending()).toBe(false);
    expect(h.venue.sent).toHaveLength(1);
  });

  it('goes on as usual when the order is found', async () => {
    const h = setup();
    const { entry } = unanswered(h);
    await h.sender.sendPending();
    h.at(later(5000));
    h.venue.views.set(entry, { venueOrderId: '77', status: 'open', reason: null });

    await h.reconciler.run();

    expect(h.store.get(entry).order).toMatchObject({ status: 'open', venueOrderId: '77' });
    expect([h.store.unanswered.length, paused(h)]).toEqual([0, false]);
  });
});

describe('Reconciler where the venue does not end the exits', () => {
  function exitOf(entryStatus: 'open' | 'filled') {
    const h = setup();
    const order = { status: entryStatus, venueOrderId: '10' } as const;
    const entry = h.store.add(buy(), { order, submittedAt: T0 });
    const exit = h.store.add(stop(), {
      parentId: entry,
      order: { status: 'open', venueOrderId: '11' },
      submittedAt: T0,
    });
    h.venue.open = [listed(h, exit), ...(entryStatus === 'open' ? [listed(h, entry)] : [])];
    return { h, exit };
  }

  it('ends them once their entry is over and the position has been gone for ten seconds', async () => {
    const { h, exit } = exitOf('filled');
    expect(await h.reconciler.run()).toBe(false);
    h.at(later(5000));
    await h.reconciler.run();
    expect(h.store.get(exit).cancelRequested).toBe(false);

    h.at(later(10_000));
    expect(await h.reconciler.run()).toBe(true);
    expect(h.store.get(exit).cancelRequested).toBe(true);
  });

  it('a reading that was only late does not count', async () => {
    const { h, exit } = exitOf('filled');
    await h.reconciler.run();
    hold(h, HELD);
    h.at(later(8000));
    await h.reconciler.run();
    hold(h);
    h.at(later(12_000));
    await h.reconciler.run();
    expect(h.store.get(exit).cancelRequested).toBe(false);
  });

  it('leaves them while the entry still waits to fill', async () => {
    const { h, exit } = exitOf('open');
    await h.reconciler.run();
    h.at(later(60_000));
    await h.reconciler.run();
    expect(h.store.get(exit).cancelRequested).toBe(false);
  });
});
