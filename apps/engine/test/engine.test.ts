import { VenueRefusedError } from '@defigents/core';
import { describe, expect, it } from 'vitest';
import { PriceBoard } from '../src/market.ts';
import { Reconciler } from '../src/reconciler.ts';
import { WalletRunner } from '../src/runner.ts';
import { groupsOf, OrderSender } from '../src/sender.ts';
import { Supervisor } from '../src/supervisor.ts';
import { ADDRESS, BTC, d, fill, harness, marketBuy, REF, stopSell, T0, type Harness } from './fakes.ts';

const later = (ms: number): Date => new Date(T0.getTime() + ms);

function sendOne(h: Harness, extra: Parameters<Harness['store']['add']>[1] = {}) {
  const entry = h.store.add(marketBuy('0.001', '101000'), extra);
  const stop = h.store.add(stopSell('0.001', '95000', '94000'), { parentId: entry, mandateId: null });
  return { entry, stop, sender: new OrderSender(h.deps, REF), reconciler: new Reconciler(h.deps, REF) };
}

describe('OrderSender', () => {
  it('sends an entry with its stop as one signed action and records the answer', async () => {
    const h = harness();
    const { entry, stop, sender } = sendOne(h);
    h.venue.onSubmit = () => [{ status: 'open', venueOrderId: '77' }, { status: 'waiting' }];

    expect(await sender.sendPending()).toBe(true);

    expect(h.signer.calls).toHaveLength(1);
    expect(h.signer.calls[0]?.mandateId).toBe('mandate-1');
    expect(h.signer.calls[0]?.unsigned.action).toEqual({ type: 'order', orders: [entry, stop] });
    expect(h.store.get(entry).order).toMatchObject({ status: 'open', venueOrderId: '77' });
    expect(h.store.get(entry).submittedAt).toEqual(T0);
    // The stop waits for its entry to fill: the reconciliation finds it among the open orders.
    expect(h.store.status(stop)).toBe('submitted');
    expect(await sender.sendPending()).toBe(false);
  });

  it('sets the leverage first when the entry asks for it', async () => {
    const h = harness();
    const { entry, sender } = sendOne(h, { leverage: 5 });
    h.venue.onSubmit = (signed) =>
      signed.action.type === 'updateLeverage' ? [{ status: 'done' }] : [{ status: 'open', venueOrderId: '1' }];

    await sender.sendPending();

    expect(h.venue.sent.map((s) => s.action.type)).toEqual(['updateLeverage', 'order']);
    expect(h.store.status(entry)).toBe('open');
  });

  it('rejects the group when the leverage cannot be set, without sending it', async () => {
    const h = harness();
    const { entry, stop, sender } = sendOne(h, { leverage: 5 });
    h.venue.onSubmit = () => {
      throw new VenueRefusedError('rejected', 'leverage too high');
    };

    await sender.sendPending();

    expect(h.venue.sent).toHaveLength(1);
    expect(h.store.get(entry).order).toMatchObject({
      status: 'rejected',
      reason: 'leverage not set: leverage too high',
    });
    expect(h.store.status(stop)).toBe('rejected');
  });

  it('refuses on the risk checks before the signer sees anything', async () => {
    const h = harness();
    const entry = h.store.add(marketBuy('0.01', '101000'));
    const sender = new OrderSender(h.deps, REF);

    expect(await sender.sendPending()).toBe(false);

    expect(h.signer.calls).toHaveLength(0);
    expect(h.store.get(entry).order.reason).toContain('largest value allowed for one order');
    expect(h.store.events).toMatchObject([{ kind: 'risk-refused', orderId: entry }]);
  });

  it('refuses new risk on a stale price', async () => {
    const h = harness();
    const entry = h.store.add(marketBuy('0.001', '101000'));
    h.prices.ticks([{ market: BTC, kind: 'mid', price: d('100000'), at: new Date(T0.getTime() - 60_000) }]);

    await new OrderSender(h.deps, REF).sendPending();

    expect(h.store.get(entry).order.reason).toContain('out of date');
  });

  it('lets only reduce-only orders through while the wallet is paused', async () => {
    const h = harness();
    h.store.wallets.set(REF.walletId, {
      ...REF,
      name: 'Trading',
      evmAddress: ADDRESS,
      solanaAddress: null,
      archAddress: null,
      paused: true,
    });
    h.venue.state = {
      ...h.venue.state,
      positions: [{ market: BTC, size: d('0.002'), entryPrice: d('99000'), liquidationPrice: null, leverage: 5 }],
    };
    const opening = h.store.add(marketBuy('0.001', '101000'));
    const closing = h.store.add(stopSell('0.001', '95000', '94000'));

    await new OrderSender(h.deps, REF).sendPending();

    expect(h.store.get(opening).order).toMatchObject({ status: 'rejected', reason: 'the wallet is paused' });
    expect(h.store.status(closing)).toBe('open');
  });

  it('rejects the orders the signer refuses and records why', async () => {
    const h = harness();
    const { entry, stop, sender } = sendOne(h);
    h.signer.mode = 'refuse';

    await sender.sendPending();

    expect(h.venue.sent).toHaveLength(0);
    expect(h.store.status(entry)).toBe('rejected');
    expect(h.store.status(stop)).toBe('rejected');
    expect(h.store.events).toMatchObject([
      { kind: 'signer-refused', orderId: entry, details: { code: 'MANDATE_REFUSED' } },
    ]);
  });

  it('rejects the orders when the signer is down: nothing was signed', async () => {
    const h = harness();
    const { entry, sender } = sendOne(h);
    h.signer.mode = 'down';

    await sender.sendPending();

    expect(h.store.get(entry).order).toMatchObject({ status: 'rejected', reason: 'the signer is not available' });
  });

  it('records a whole refusal of the venue as rejected', async () => {
    const h = harness();
    const { entry, sender } = sendOne(h);
    h.venue.onSubmit = () => {
      throw new VenueRefusedError('insufficient-margin', 'Insufficient margin');
    };

    await sender.sendPending();

    expect(h.store.get(entry).order).toMatchObject({ status: 'rejected', reason: 'Insufficient margin' });
  });

  it('rejects exits whose entry already left', () => {
    const h = harness();
    const entry = h.store.add(marketBuy('0.001', '101000'), { order: { status: 'open' } });
    const exit = h.store.add(stopSell('0.001', '95000', '94000'), { parentId: entry });
    const pending = [...h.store.orders.values()].filter((o) => o.order.status === 'pending');
    expect(groupsOf(pending)).toEqual({ groups: [], orphans: [h.store.get(exit)] });
  });
});

describe('a send without an answer', () => {
  it('leaves the orders unknown, then the lookup settles them, never a second send', async () => {
    const h = harness();
    const { entry, stop, sender, reconciler } = sendOne(h);
    h.venue.onSubmit = () => {
      throw new Error('timeout');
    };

    await sender.sendPending();
    expect(h.store.status(entry)).toBe('unknown');

    // Not found before the action expires: it may still arrive.
    h.at(later(5_000));
    await reconciler.run();
    expect(h.store.status(entry)).toBe('unknown');

    // The entry arrived and rests; the stop never did and its action has expired.
    h.venue.views.set(entry, { venueOrderId: '88', status: 'open', reason: null });
    h.at(later(30_000));
    await reconciler.run();
    expect(h.store.get(entry).order).toMatchObject({ status: 'open', venueOrderId: '88' });
    expect(h.store.get(stop).order).toMatchObject({ status: 'expired', reason: 'never-arrived' });

    expect(await sender.sendPending()).toBe(false);
    expect(h.venue.sent).toHaveLength(1);
  });

  it('after a restart, orders written as sent are looked up, not sent again', async () => {
    const h = harness();
    const entry = h.store.add(marketBuy('0.001', '101000'), {
      order: { status: 'submitted', sendBy: later(20_000) },
      submittedAt: T0,
    });

    expect(await new OrderSender(h.deps, REF).sendPending()).toBe(false);
    h.at(later(1_000));
    await new Reconciler(h.deps, REF).run();

    expect(h.venue.sent).toHaveLength(0);
    expect(h.venue.lookups).toEqual([entry]);
  });
});

describe('Reconciler', () => {
  it('applies partial fills, then the last one, each once', async () => {
    const h = harness();
    const id = h.store.add(marketBuy('0.002', '101000'), {
      order: { status: 'open', venueOrderId: '9' },
      submittedAt: T0,
    });
    h.venue.open = [
      {
        venueOrderId: '9',
        orderId: id,
        status: 'open',
        reason: null,
        market: BTC,
        side: 'buy',
        size: d('0.002'),
        remaining: d('0.001'),
        price: d('101000'),
        reduceOnly: false,
      },
    ];
    h.venue.fillList = [fill('f1', h.store.get(id), '0.001', later(1_000))];
    h.venue.state = {
      ...h.venue.state,
      positions: [{ market: BTC, size: d('0.001'), entryPrice: d('100000'), liquidationPrice: null, leverage: 5 }],
    };
    const reconciler = new Reconciler(h.deps, REF);

    h.at(later(2_000));
    await reconciler.run();
    expect(h.store.get(id).order).toMatchObject({ status: 'partially_filled', filled: d('0.001') });
    expect(h.store.held).toHaveLength(1);

    h.venue.open = [];
    h.venue.fillList = [...h.venue.fillList, fill('f2', h.store.get(id), '0.001', later(3_000))];
    h.at(later(4_000));
    await reconciler.run();
    await reconciler.run();

    expect(h.store.get(id).order).toMatchObject({ status: 'filled', filled: d('0.002') });
    expect(h.store.fills.map((f) => f.id)).toEqual(['f1', 'f2']);
    expect(h.store.events).toEqual([]);
  });

  it('pauses the wallet once when someone else trades with it', async () => {
    const h = harness();
    h.venue.open = [
      {
        venueOrderId: '500',
        orderId: undefined,
        status: 'open',
        reason: null,
        market: BTC,
        side: 'sell',
        size: d('1'),
        remaining: d('1'),
        price: d('120000'),
        reduceOnly: false,
      },
    ];
    const reconciler = new Reconciler(h.deps, REF);

    await reconciler.run();
    await reconciler.run();

    expect(h.store.foreign).toEqual([
      {
        events: [expect.objectContaining({ kind: 'foreign-order', once: '500' })],
        orders: 1,
        trades: 0,
        venueName: 'Hyperliquid',
      },
    ]);
    expect(h.store.wallets.get(REF.walletId)?.paused).toBe(true);
  });

  it('does not count liquidations as foreign trades', async () => {
    const h = harness();
    const someone = h.store.get(h.store.add(stopSell('0.001', '95000', '94000')));
    h.store.orders.clear();
    h.venue.fillList = [{ ...fill('liq', someone, '0.001', T0, '600'), orderId: undefined, kind: 'liquidation' }];

    await new Reconciler(h.deps, REF).run();

    expect(h.store.foreign).toEqual([]);
    expect(h.store.fillOwners.get('liq')).toBeNull();
  });

  it('skips an account with nothing on it', async () => {
    const h = harness();
    h.venue.state = { equity: d('0'), withdrawable: d('0'), positions: [] };
    h.venue.open = [
      {
        venueOrderId: '500',
        orderId: undefined,
        status: 'open',
        reason: null,
        market: BTC,
        side: 'sell',
        size: d('1'),
        remaining: d('1'),
        price: d('120000'),
        reduceOnly: false,
      },
    ];

    await new Reconciler(h.deps, REF).run();

    expect(h.store.foreign).toEqual([]);
  });

  it('reads funding while a position is held, at most every ten minutes', async () => {
    const h = harness();
    h.venue.state = {
      ...h.venue.state,
      positions: [{ market: BTC, size: d('0.001'), entryPrice: d('100000'), liquidationPrice: null, leverage: 5 }],
    };
    h.venue.fundingList = [
      { market: BTC, at: later(-60_000), amount: d('-0.01'), rate: d('0.0000125'), size: d('0.001') },
    ];
    const reconciler = new Reconciler(h.deps, REF);

    await reconciler.run();
    await reconciler.run();

    expect(h.store.funding).toHaveLength(1);
  });

  it('reads it once more when the position closes: a payment may have come since', async () => {
    const h = harness();
    const payment = { market: BTC, amount: d('-0.01'), rate: d('0.0000125'), size: d('0.001') };
    const held = { market: BTC, size: d('0.001'), entryPrice: d('100000'), liquidationPrice: null, leverage: 5 };
    h.venue.state = { ...h.venue.state, positions: [held] };
    const reconciler = new Reconciler(h.deps, REF);
    await reconciler.run();
    expect(h.store.funding).toEqual([]);

    h.at(later(30_000));
    h.venue.state = { ...h.venue.state, positions: [] };
    h.venue.fundingList = [{ ...payment, at: later(20_000) }];
    await reconciler.run();
    expect(h.store.funding).toHaveLength(1);

    // Closed for good: nothing more is asked.
    h.venue.fundingList = [{ ...payment, at: later(40_000) }];
    await reconciler.run();
    expect(h.store.funding).toHaveLength(1);
  });
});

describe('cancels', () => {
  it('cancels unsent orders here and sends the others once every 30 seconds', async () => {
    const h = harness();
    const unsent = h.store.add(marketBuy('0.001', '101000'), { cancelRequested: true });
    const resting = h.store.add(marketBuy('0.001', '101000'), {
      order: { status: 'open', venueOrderId: '3' },
      cancelRequested: true,
    });
    const sender = new OrderSender(h.deps, REF);
    h.venue.onSubmit = () => [{ status: 'done' }];

    expect(await sender.sendCancels()).toBe(true);
    expect(h.store.status(unsent)).toBe('cancelled');
    expect(h.venue.sent.map((s) => s.action)).toEqual([{ type: 'cancel', orders: [resting] }]);

    h.at(later(10_000));
    await sender.sendCancels();
    expect(h.venue.sent).toHaveLength(1);
    h.at(later(31_000));
    await sender.sendCancels();
    expect(h.venue.sent).toHaveLength(2);
  });
});

describe('PriceBoard', () => {
  it('asks for a reconciliation when the stream comes back, not on the first connection', () => {
    let reconciles = 0;
    const board = new PriceBoard({ markets: () => [BTC], onReconnect: () => (reconciles += 1) });
    board.connection('up');
    board.connection('down');
    board.connection('up');
    board.connection('up');
    expect(reconciles).toBe(1);
  });
});

describe('WalletRunner', () => {
  it('runs one task at a time, merges requests and reconciles after a send', async () => {
    const done: string[] = [];
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const runner = new WalletRunner(
      REF,
      {
        send: async () => {
          await gate;
          done.push('send');
          return done.length === 1;
        },
        manage: () => Promise.resolve(false),
        reconcile: () => {
          done.push('reconcile');
          return Promise.resolve(false);
        },
      },
      () => true,
    );
    runner.request('send');
    runner.request('send');
    runner.request('send');
    release();
    await runner.idle();
    expect(done).toEqual(['send', 'send', 'reconcile']);
  });

  it('does nothing once the lease may have run out', async () => {
    let calls = 0;
    const runner = new WalletRunner(
      REF,
      {
        send: () => Promise.resolve(Boolean(++calls)),
        manage: () => Promise.resolve(false),
        reconcile: () => Promise.resolve(false),
      },
      () => false,
    );
    runner.request('send');
    await runner.idle();
    expect(calls).toBe(0);
  });
});

describe('Supervisor', () => {
  it('serves the wallets it holds, stops sending when the lease runs out, gives them back on stop', async () => {
    let now = 0;
    let held = [REF];
    const released: string[] = [];
    const runners: { valid: () => boolean; tasks: string[] }[] = [];
    const supervisor = new Supervisor({
      holder: 'engine-1',
      leases: {
        claim: () => Promise.resolve(held),
        release: (holder) => {
          released.push(holder);
          return Promise.resolve(1);
        },
      },
      runnersOf: (ref, valid) => {
        const record = { valid, tasks: [] as string[] };
        runners.push(record);
        const runner = Object.assign(
          new WalletRunner(
            ref,
            {
              send: () => Promise.resolve(false),
              manage: () => Promise.resolve(false),
              reconcile: () => Promise.resolve(false),
            },
            valid,
          ),
          {
            request: (task: string) => record.tasks.push(task),
          },
        );
        return [runner];
      },
      now: () => now,
      reconcileMs: 60_000,
    });

    await supervisor.claim();
    expect(supervisor.wallets()).toEqual([REF]);
    expect(runners[0]?.tasks).toEqual(['reconcile', 'send']);
    supervisor.wake(REF.walletId);
    expect(runners[0]?.tasks.at(-1)).toBe('send');

    now = 44_000;
    expect(runners[0]?.valid()).toBe(true);
    now = 46_000;
    expect(runners[0]?.valid()).toBe(false);

    held = [];
    await supervisor.claim();
    expect(supervisor.wallets()).toEqual([]);

    await supervisor.stop();
    expect(released).toEqual(['engine-1']);
  });
});
