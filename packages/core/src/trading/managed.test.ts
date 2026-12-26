import { describe, expect, it } from 'vitest';
import {
  DEFAULT_MANAGED_OPTIONS,
  dependencyOf,
  manageExit,
  NEW_MANAGED_STATE,
  orphanedExits,
  withCarrierFills,
  type ManagedContext,
  type ManagedState,
} from './managed.ts';
import { newOrder, type OrderIntent, type OrderType, type TrailDistance } from './order.ts';
import { BTC, BTC_PERP, d, ETH, limitBuy } from './trading-fixtures.test-support.ts';
import type { TrailView } from './venue.ts';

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

describe("the venue's own trailing stop (ADR 0058)", () => {
  const withShares = { ...DEFAULT_MANAGED_OPTIONS, trailing: { share: true } };
  const withAmounts = { ...DEFAULT_MANAGED_OPTIONS, trailing: { share: false } };
  const amount = (value: string) => ({ unit: 'price', value: d(value) }) as const;
  const placed: ManagedState = {
    ...NEW_MANAGED_STATE,
    best: d('100000'),
    stop: d('99000'),
    placedAt: T0,
    keeper: 'venue',
  };
  const share = { unit: 'bps', value: 100 } as const;
  const carrierAt = (told?: TrailView, distance: TrailDistance = share) => ({
    id: 'trail-1',
    triggerPrice: null,
    trailing: { distance, told },
  });

  it('is placed once, as asked, where the venue takes shares', () => {
    const step = manageExit(trailing, NEW_MANAGED_STATE, context('100000', { position: d('0.0015') }), withShares);
    expect(step).toEqual({
      kind: 'place',
      replaces: null,
      state: placed,
      intent: { ...trailing, size: '0.0015' },
    });
  });

  it('is placed with an amount where the venue takes no shares, measured where it starts', () => {
    const place = (type: OrderType, side: 'buy' | 'sell', price: string) => {
      const position = d(side === 'sell' ? '0.002' : '-0.002');
      return manageExit(exit(type, side), NEW_MANAGED_STATE, context(price, { position }), withAmounts);
    };
    expect(place(trailing.type, 'sell', '100000')).toMatchObject({
      state: { best: '100000', stop: '99000' },
      intent: { type: { kind: 'trailing', distance: amount('1000'), activationPrice: null } },
    });
    // Not there yet: the amount is 1% of the price it starts at, and nothing is followed until then.
    const later110 = { kind: 'trailing', distance: share, activationPrice: d('110000') } as const;
    expect(place(later110, 'sell', '100000')).toMatchObject({
      state: { best: null, stop: null, keeper: 'venue' },
      intent: { type: { distance: amount('1100'), activationPrice: '110000' } },
    });
    // Already past it: it starts at once.
    expect(place(later110, 'buy', '100000')).toMatchObject({
      state: { best: '100000', stop: '101000' },
      intent: { side: 'buy', type: { distance: amount('1000'), activationPrice: null } },
    });
  });

  it('is left to the venue, which says where it is; past what it said the level is reckoned', () => {
    const follow = (price: string, told?: TrailView, distance?: TrailDistance) =>
      manageExit(
        trailing,
        placed,
        context(price, { now: later(60_000), carrier: carrierAt(told, distance) }),
        withShares,
      );
    expect(follow('102000')).toEqual({ kind: 'wait', state: { ...placed, best: '102000', stop: '100980' } });
    expect(follow('101000', { best: d('102000'), level: d('100981') })).toMatchObject({
      state: { best: '102000', stop: '100981' },
    });
    expect(follow('103000', { best: d('102000'), level: d('100980') })).toMatchObject({
      state: { best: '103000', stop: '101970' },
    });
    // With an amount: that of the order placed, not the share asked.
    expect(follow('102000', undefined, amount('1000'))).toMatchObject({ state: { stop: '101000' } });
    // The venue does not follow yet, and the price is no better: nothing to write down.
    expect(follow('99500', { best: null, level: null })).toEqual({ kind: 'wait', state: placed });
  });

  it('gives way at once to a stop of the engine when it goes away', () => {
    const back = manageExit(trailing, placed, context('99500', { now: later(5000) }), withShares);
    expect(back).toMatchObject({
      kind: 'place',
      state: { best: '100000', stop: '99000', keeper: 'engine', retries: 0 },
      intent: { type: { kind: 'trigger', trigger: 'stop', triggerPrice: '99000' } },
    });
    if (back.kind !== 'place') throw new Error('expected a placement');
    // From then on the engine moves it, and never goes back to the venue's.
    const carrier = { id: 'stop-1', triggerPrice: d('99000') };
    const moved = manageExit(trailing, back.state, context('101000', { now: later(60_000), carrier }), withShares);
    expect(moved).toMatchObject({ kind: 'place', replaces: 'stop-1', intent: { type: { kind: 'trigger' } } });
    const gone = manageExit(trailing, back.state, context('100000', { now: later(60_000) }), withShares);
    expect(gone).toMatchObject({ kind: 'place', state: { retries: 1 }, intent: { type: { kind: 'trigger' } } });
  });

  it('closes at market when it went away with the price already past its level', () => {
    const step = manageExit(trailing, placed, context('98900', { now: later(5000) }), withShares);
    expect(step).toMatchObject({
      kind: 'place',
      state: { stop: '99000', keeper: 'engine' },
      intent: { size: '0.002', reduceOnly: true, type: { kind: 'market' } },
    });
  });

  it('is not used for a bot, nor for an exit that already has a stop of the engine', () => {
    const ofBot = { ...trailing, bot: 'bot-1' };
    const kindOf = (order: OrderIntent, state: ManagedState, extra: Partial<ManagedContext> = {}) => {
      const step = manageExit(order, state, context('101000', { now: later(60_000), ...extra }), withShares);
      return step.kind === 'place' ? step.intent.type.kind : step.kind;
    };
    expect(kindOf(ofBot, NEW_MANAGED_STATE)).toBe('trigger');
    expect(kindOf(trailing, { ...NEW_MANAGED_STATE, distance: amount('500') })).toBe('trigger');
    const before = { ...placed, keeper: undefined };
    expect(kindOf(trailing, before)).toBe('trigger');
    expect(kindOf(trailing, before, { carrier: { id: 'stop-1', triggerPrice: d('99000') } })).toBe('trigger');
  });

  it('waits for a price and a position like any other, and keeps to the engine a distance below a tick', () => {
    const stale = context('100000', { mark: { price: d('100000'), at: later(-20_000) } });
    expect(manageExit(trailing, NEW_MANAGED_STATE, stale, withShares).kind).toBe('wait');
    const flat = context('100000', { position: d('0') });
    expect(manageExit(trailing, NEW_MANAGED_STATE, flat, withShares).kind).toBe('wait');
    const all = exit({ kind: 'trailing', distance: amount('100000'), activationPrice: null });
    expect(manageExit(all, NEW_MANAGED_STATE, context('100000'), withAmounts).kind).toBe('wait');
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
