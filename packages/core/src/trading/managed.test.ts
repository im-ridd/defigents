import { describe, expect, it } from 'vitest';
import {
  dependencyOf,
  manageExit,
  NEW_MANAGED_STATE,
  orphanedExits,
  withCarrierFills,
  type ManagedContext,
  type ManagedState,
} from './managed.ts';
import { newOrder, type OrderIntent, type OrderType } from './order.ts';
import { BTC, BTC_PERP, d, ETH, limitBuy } from './trading-fixtures.test-support.ts';

const T0 = new Date('2026-12-16T10:00:00Z');
const later = (ms: number): Date => new Date(T0.getTime() + ms);

function exit(type: OrderType, side: 'buy' | 'sell' = 'sell', size = '0.002'): OrderIntent {
  return { venue: BTC_PERP.venue, market: BTC, side, size: d(size), type, reduceOnly: true, bot: null };
}

function context(price: string, extra: Partial<ManagedContext> = {}): ManagedContext {
  const now = extra.now ?? T0;
  return {
    now,
    instrument: BTC_PERP,
    mark: { price: d(price), at: now },
    position: d('0.002'),
    entryPrice: d('100000'),
    remaining: d('0.002'),
    carrier: null,
    ...extra,
  };
}

const trailing = exit({ kind: 'trailing', distance: { unit: 'bps', value: 100 }, activationPrice: null });

describe('trailing stop', () => {
  it('places a stop 1% under the best price, sized to what is held', () => {
    const step = manageExit(trailing, NEW_MANAGED_STATE, context('100000', { position: d('0.0015') }));
    expect(step).toMatchObject({
      kind: 'place',
      replaces: null,
      state: { best: '100000', stop: '99000', placedAt: T0, retries: 0 },
      intent: {
        side: 'sell',
        size: '0.0015',
        reduceOnly: true,
        type: { kind: 'trigger', trigger: 'stop', triggerPrice: '99000', worstPrice: '94050' },
      },
    });
  });

  it('moves the stop up after a gain of 0.2% and 30 seconds, never down', () => {
    const placed: ManagedState = { best: d('100000'), stop: d('99000'), placedAt: T0, retries: 0 };
    const carrier = { id: 'stop-1', triggerPrice: d('99000') };
    // Too little: 100100 gives a stop at 99099, less than 0.2% above 99000.
    const small = manageExit(trailing, placed, context('100100', { now: later(60_000), carrier }));
    expect(small).toEqual({ kind: 'wait', state: { ...placed, best: '100100' } });
    // Enough, but too soon.
    const soon = manageExit(trailing, placed, context('101000', { now: later(10_000), carrier }));
    expect(soon.kind).toBe('wait');
    const moved = manageExit(trailing, placed, context('101000', { now: later(31_000), carrier }));
    expect(moved).toMatchObject({ kind: 'place', replaces: 'stop-1', state: { best: '101000', stop: '99990' } });
    // The price falls back: the best and the stop stay where they were.
    const back = manageExit(trailing, placed, context('99500', { now: later(60_000), carrier }));
    expect(back).toEqual({ kind: 'wait', state: placed });
  });

  it('waits for its activation price, then follows a short from below', () => {
    const short = exit(
      { kind: 'trailing', distance: { unit: 'price', value: d('500') }, activationPrice: d('98000') },
      'buy',
    );
    const position = d('-0.002');
    expect(manageExit(short, NEW_MANAGED_STATE, context('99000', { position })).kind).toBe('wait');
    const step = manageExit(short, NEW_MANAGED_STATE, context('97900', { position }));
    expect(step).toMatchObject({ kind: 'place', state: { best: '97900', stop: '98400' }, intent: { side: 'buy' } });
  });

  it('follows the distance set in its memory over its own, still only in favour (Agents 4-7)', () => {
    const placed: ManagedState = { best: d('100000'), stop: d('99000'), placedAt: T0, retries: 0 };
    const carrier = { id: 'stop-1', triggerPrice: d('99000') };
    const tighter = { ...placed, distance: { unit: 'price', value: d('500') } } as const;
    const moved = manageExit(trailing, tighter, context('100000', { now: later(31_000), carrier }));
    expect(moved).toMatchObject({
      kind: 'place',
      replaces: 'stop-1',
      state: { stop: '99500', distance: tighter.distance },
    });
    // A wider distance would lower the stop: it stays.
    const wider = { ...placed, distance: { unit: 'price', value: d('2000') } } as const;
    expect(manageExit(trailing, wider, context('100000', { now: later(31_000), carrier })).kind).toBe('wait');
  });

  it('does nothing on a stale price or without a position on its side', () => {
    const stale = context('100000', { mark: { price: d('100000'), at: later(-20_000) } });
    expect(manageExit(trailing, NEW_MANAGED_STATE, stale).kind).toBe('wait');
    expect(manageExit(trailing, NEW_MANAGED_STATE, context('100000', { position: d('-0.002') })).kind).toBe('wait');
    expect(manageExit(trailing, NEW_MANAGED_STATE, context('100000', { position: d('0') })).kind).toBe('wait');
  });

  it('places its stop again when it went away, a few times, then gives up', () => {
    let state: ManagedState = { best: d('100000'), stop: d('99000'), placedAt: T0, retries: 0 };
    expect(manageExit(trailing, state, context('100000', { now: later(10_000) })).kind).toBe('wait');
    for (let i = 1; i <= 3; i += 1) {
      const step = manageExit(trailing, state, context('100000', { now: later(i * 31_000) }));
      if (step.kind !== 'place') throw new Error('expected a placement');
      expect(step.state.retries).toBe(i);
      state = step.state;
    }
    expect(manageExit(trailing, state, context('100000', { now: later(200_000) })).kind).toBe('give-up');
  });
});

describe('break-even stop', () => {
  const breakeven = exit({ kind: 'breakeven', afterGainBps: 150, offsetBps: 10 });

  it('waits for the gain, then puts the stop just past the entry', () => {
    expect(manageExit(breakeven, NEW_MANAGED_STATE, context('101000')).kind).toBe('wait');
    const step = manageExit(breakeven, NEW_MANAGED_STATE, context('101500'));
    expect(step).toMatchObject({
      kind: 'place',
      state: { stop: '100100' },
      intent: { type: { kind: 'trigger', trigger: 'stop', triggerPrice: '100100' } },
    });
  });

  it('keeps its stop once placed, whatever the price does', () => {
    const placed: ManagedState = { ...NEW_MANAGED_STATE, stop: d('100100'), placedAt: T0 };
    const carrier = { id: 'stop-1', triggerPrice: d('100100') };
    expect(manageExit(breakeven, placed, context('120000', { now: later(60_000), carrier }))).toEqual({
      kind: 'wait',
      state: placed,
    });
  });

  it('needs the entry price', () => {
    expect(manageExit(breakeven, NEW_MANAGED_STATE, context('110000', { entryPrice: null })).kind).toBe('wait');
  });
});

describe('time exit', () => {
  const timeExit = exit({ kind: 'time-exit', at: later(3_600_000) }, 'buy');
  const short = { position: d('-0.003'), remaining: d('0.002') };

  it('closes what it covers with a market order at its time', () => {
    expect(manageExit(timeExit, NEW_MANAGED_STATE, context('100000', short)).kind).toBe('wait');
    const step = manageExit(timeExit, NEW_MANAGED_STATE, context('100000', { ...short, now: later(3_600_000) }));
    expect(step).toMatchObject({
      kind: 'place',
      intent: { side: 'buy', size: '0.002', reduceOnly: true, type: { kind: 'market', worstPrice: '101000' } },
    });
  });

  it('waits while its close is on the venue', () => {
    const carrier = { id: 'close-1', triggerPrice: null };
    const step = manageExit(timeExit, NEW_MANAGED_STATE, context('100000', { ...short, now: later(4e6), carrier }));
    expect(step.kind).toBe('wait');
  });
});

describe('dependencyOf', () => {
  it('lets exits go once their entry filled, carriers while their exit is live', () => {
    const entry = newOrder('e', limitBuy('0.002', '100000'), 'native', T0);
    expect(dependencyOf(entry)).toBe('wait');
    expect(dependencyOf({ ...entry, status: 'filled', filled: d('0.002') })).toBe('ready');
    expect(dependencyOf({ ...entry, status: 'cancelled', filled: d('0.001') })).toBe('ready');
    expect(dependencyOf({ ...entry, status: 'cancelled' })).toBe('gone');
    expect(dependencyOf(undefined)).toBe('gone');
    const managed = newOrder('m', trailing, 'synthetic', T0);
    expect(dependencyOf(managed)).toBe('wait');
    expect(dependencyOf({ ...managed, status: 'open' })).toBe('ready');
    expect(dependencyOf({ ...managed, status: 'cancelled' })).toBe('gone');
  });
});

describe('withCarrierFills', () => {
  it('fills the managed exit with what its carriers closed', () => {
    const managed = { ...newOrder('m', trailing, 'synthetic', T0), status: 'open' as const };
    const carrier = (filled: string) => ({ ...newOrder('c', trailing, 'native', T0), filled: d(filled) });
    expect(withCarrierFills(managed, [carrier('0')], T0)).toBe(managed);
    expect(withCarrierFills(managed, [carrier('0.001')], T0)).toMatchObject({ status: 'open', filled: '0.001' });
    expect(withCarrierFills(managed, [carrier('0.001'), carrier('0.0015')], T0)).toMatchObject({
      status: 'filled',
      filled: '0.002',
    });
  });
});

describe('orphanedExits', () => {
  it('finds exits whose position is gone or turned around', () => {
    const exits = [
      { id: 'a', market: BTC, side: 'sell' as const },
      { id: 'b', market: ETH, side: 'sell' as const },
      { id: 'c', market: ETH, side: 'buy' as const },
    ];
    expect(orphanedExits(exits, [{ market: BTC, size: d('0.1') }])).toEqual(['b', 'c']);
    expect(orphanedExits(exits, [{ market: ETH, size: d('0.1') }])).toEqual(['a', 'c']);
  });
});
