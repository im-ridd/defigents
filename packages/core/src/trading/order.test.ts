import { describe, expect, it } from 'vitest';
import {
  applyOrderEvent,
  chooseExecution,
  eventsOfLookup,
  newOrder,
  OrderStateError,
  type Order,
  type OrderEvent,
} from './order.ts';
import { d, fill, HYPERLIQUID_FEATURES, limitBuy } from './trading-fixtures.test-support.ts';

const at = new Date(Date.UTC(2026, 11, 15, 12));
const later = new Date(at.getTime() + 60_000);
const sendBy = new Date(at.getTime() + 10_000);

function run(order: Order, ...events: OrderEvent[]): Order {
  return events.reduce(applyOrderEvent, order);
}

const fresh = () => newOrder('order-1', limitBuy('0.003', '97000'), 'native', at);
const submitted = () => run(fresh(), { type: 'submitted', at, sendBy });

describe('execution', () => {
  const none = { ...HYPERLIQUID_FEATURES, postOnly: false, triggers: false, trailing: null, twap: false };
  const trailing = { kind: 'trailing', distance: { unit: 'bps', value: 100 }, activationPrice: null } as const;
  const stop = { kind: 'trigger', trigger: 'stop', triggerPrice: d('90000'), worstPrice: d('89000') } as const;

  it('keeps on the venue what the venue can hold', () => {
    expect(chooseExecution(trailing, true, HYPERLIQUID_FEATURES)).toBe('native');
    expect(chooseExecution(stop, true, HYPERLIQUID_FEATURES)).toBe('native');
    expect(chooseExecution({ kind: 'twap', minutes: 30 }, false, HYPERLIQUID_FEATURES)).toBe('native');
  });

  it('watches the price itself for stops and trailing the venue lacks', () => {
    expect(chooseExecution(trailing, true, none)).toBe('synthetic');
    expect(chooseExecution(stop, true, none)).toBe('synthetic');
    expect(chooseExecution({ kind: 'market', worstPrice: d('1') }, false, none)).toBe('native');
  });

  it('keeps a trailing by a share itself where the venue only takes amounts', () => {
    const amounts = { ...HYPERLIQUID_FEATURES, trailing: { share: false } };
    const byAmount = { ...trailing, distance: { unit: 'price', value: d('500') } } as const;
    expect(chooseExecution(trailing, true, amounts)).toBe('synthetic');
    expect(chooseExecution(byAmount, true, amounts)).toBe('native');
  });

  it('manages break-even stops and time exits itself, only to reduce', () => {
    const breakeven = { kind: 'breakeven', afterGainBps: 100, offsetBps: 10 } as const;
    const timeExit = { kind: 'time-exit', at } as const;
    expect(chooseExecution(breakeven, true, HYPERLIQUID_FEATURES)).toBe('synthetic');
    expect(chooseExecution(timeExit, true, HYPERLIQUID_FEATURES)).toBe('synthetic');
    expect(chooseExecution(timeExit, false, HYPERLIQUID_FEATURES)).toBeNull();
  });

  it('cannot fake post-only, a TWAP or reduce-only', () => {
    expect(chooseExecution({ kind: 'limit', price: d('1'), timeInForce: 'post-only' }, false, none)).toBeNull();
    expect(chooseExecution({ kind: 'twap', minutes: 30 }, false, none)).toBeNull();
    expect(chooseExecution(stop, true, { ...HYPERLIQUID_FEATURES, reduceOnly: false })).toBeNull();
  });
});

describe('order life', () => {
  it('goes from pending to filled through partial fills', () => {
    let order = submitted();
    expect(order).toMatchObject({ status: 'submitted', sendBy });
    order = run(order, { type: 'accepted', at, venueOrderId: '77' });
    expect(order).toMatchObject({ status: 'open', venueOrderId: '77' });
    order = run(order, { type: 'fill', at, fill: fill('buy', '0.001', '97000') });
    expect(order).toMatchObject({ status: 'partially_filled', filled: '0.001' });
    order = run(order, { type: 'fill', at: later, fill: fill('buy', '0.002', '96990') });
    expect(order).toMatchObject({ status: 'filled', filled: '0.003', updatedAt: later });
  });

  it('counts a fill read twice once, and takes a fill before the acceptance', () => {
    const first = fill('buy', '0.001', '97000');
    const order = run(
      submitted(),
      { type: 'fill', at, fill: first },
      { type: 'fill', at, fill: first },
      { type: 'accepted', at, venueOrderId: '77' },
    );
    expect(order).toMatchObject({ status: 'partially_filled', filled: '0.001', venueOrderId: '77' });
  });

  it('ends filled when a cancel comes after the last fill, and keeps late fills on a cancelled order', () => {
    const done = run(submitted(), { type: 'fill', at, fill: fill('buy', '0.003', '97000') }, { type: 'cancelled', at });
    expect(done.status).toBe('filled');
    const cancelled = run(
      submitted(),
      { type: 'cancelled', at },
      { type: 'fill', at, fill: fill('buy', '0.001', '1') },
    );
    expect(cancelled).toMatchObject({ status: 'cancelled', filled: '0.001' });
  });

  it('goes unknown when a send times out, and only then', () => {
    expect(run(submitted(), { type: 'timed-out', at }).status).toBe('unknown');
    const open = run(submitted(), { type: 'accepted', at, venueOrderId: '1' }, { type: 'timed-out', at });
    expect(open.status).toBe('open');
  });

  it('ends filled in about the coins asked where the venue turns dollars into coins', () => {
    const about = (size: string) => ({ type: 'fill', at, fill: fill('buy', size, '1'), aboutSize: true }) as const;
    expect(run(submitted(), about('0.0029'))).toMatchObject({ status: 'filled', filled: '0.0029' });
    // Never more than asked: the fills tell the coins.
    expect(run(submitted(), about('0.0031'))).toMatchObject({ status: 'filled', filled: '0.003' });
    expect(run(submitted(), about('0.001'))).toMatchObject({ status: 'partially_filled', filled: '0.001' });
    expect(() => run(submitted(), about('0.004'))).toThrow(OrderStateError);
  });

  it('takes an exit that closed more than its size, where it also closes what was added since', () => {
    const exit = { ...submitted(), intent: { ...submitted().intent, reduceOnly: true } };
    const event = { type: 'fill', at, fill: fill('buy', '0.005', '1') } as const;
    expect(run(exit, { ...event, aboutSize: true })).toMatchObject({ status: 'filled', filled: '0.003' });
    expect(() => run(exit, event)).toThrow(OrderStateError);
  });

  it('refuses contradictions', () => {
    const rejected = run(submitted(), { type: 'rejected', at, reason: 'margin' });
    expect(rejected).toMatchObject({ status: 'rejected', reason: 'margin' });
    expect(() => run(rejected, { type: 'fill', at, fill: fill('buy', '0.001', '1') })).toThrow(OrderStateError);
    expect(() => run(submitted(), { type: 'fill', at, fill: fill('buy', '0.004', '1') })).toThrow(OrderStateError);
    expect(() => run(submitted(), { type: 'fill', at, fill: fill('sell', '0.001', '1') })).toThrow(OrderStateError);
    const open = run(submitted(), { type: 'accepted', at, venueOrderId: '1' });
    expect(() => run(open, { type: 'rejected', at, reason: 'late' })).toThrow(OrderStateError);
  });

  it('changes nothing on stale events', () => {
    const filled = run(submitted(), { type: 'fill', at, fill: fill('buy', '0.003', '1') });
    expect(run(filled, { type: 'accepted', at, venueOrderId: '9' }, { type: 'expired', at, reason: 'x' })).toBe(filled);
    expect(run(filled, { type: 'submitted', at: later, sendBy: null })).toBe(filled);
  });
});

describe('lookups after a timeout', () => {
  const unknown = () => run(submitted(), { type: 'timed-out', at });

  it('waits while the action could still arrive, then expires the order as never arrived', () => {
    expect(eventsOfLookup(unknown(), null, at)).toEqual([]);
    const events = eventsOfLookup(unknown(), null, later);
    expect(run(unknown(), ...events)).toMatchObject({ status: 'expired', reason: 'never-arrived' });
  });

  it('gives a lookup that is not proven yet some more time', () => {
    expect(eventsOfLookup(unknown(), null, later, 3_600_000)).toEqual([]);
  });

  it('follows a stop that triggered under its new id', () => {
    const open = run(submitted(), { type: 'accepted', at, venueOrderId: '5' });
    const view = { venueOrderId: '5', status: 'filled', reason: null, successorId: '6' } as const;
    const after = run(open, ...eventsOfLookup(open, view, at));
    expect(after).toMatchObject({ status: 'open', venueOrderId: '6' });
    expect(run(after, ...eventsOfLookup(after, view, at))).toEqual(after);
    const ended = run(open, ...eventsOfLookup(open, { ...view, status: 'cancelled' }, at));
    expect(ended).toMatchObject({ status: 'cancelled', venueOrderId: '6' });
  });

  it('follows what the venue says it has', () => {
    const view = (status: 'open' | 'cancelled' | 'rejected') => ({ venueOrderId: '5', status, reason: null });
    expect(run(unknown(), ...eventsOfLookup(unknown(), view('open'), at)).status).toBe('open');
    expect(run(unknown(), ...eventsOfLookup(unknown(), view('cancelled'), at)).status).toBe('cancelled');
    expect(run(unknown(), ...eventsOfLookup(unknown(), view('rejected'), at)).status).toBe('rejected');
  });
});
