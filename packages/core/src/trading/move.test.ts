import { describe, expect, it } from 'vitest';
import type { TicketExit } from './exit-plan.ts';
import { goesOnFirst, movedEntry, movedExit, replacementStep, stopsToTakeOff } from './move.ts';
import { newOrder, type Order, type OrderIntent, type OrderType } from './order.ts';
import { BTC, BTC_PERP, d } from './trading-fixtures.test-support.ts';

const MARK = d('100000');
const AT = new Date('2026-12-25T10:00:00Z');
const LONG = { side: 'long', size: d('0.002') } as const;

const limit = (price: string): OrderType => ({ kind: 'limit', price: d(price), timeInForce: 'gtc' });
const trigger = (kind: 'take-profit' | 'stop', at: string): OrderType => ({
  kind: 'trigger',
  trigger: kind,
  triggerPrice: d(at),
  worstPrice: d(at),
});

function intent(type: OrderType, extra: Partial<OrderIntent> = {}): OrderIntent {
  return {
    venue: BTC_PERP.venue,
    market: BTC,
    side: 'sell',
    size: d('0.002'),
    type,
    reduceOnly: true,
    bot: null,
    ...extra,
  };
}

const waiting = (type: OrderType, filled = '0', extra: Partial<OrderIntent> = {}) => ({
  intent: intent(type, extra),
  filled: d(filled),
});

describe('movedExit', () => {
  it('writes a stop, a take profit or a closing limit again at the new price', () => {
    const stop = movedExit(BTC_PERP, MARK, LONG, waiting(trigger('stop', '95000')), d('97000'));
    expect(stop).toEqual(
      intent({ kind: 'trigger', trigger: 'stop', triggerPrice: d('97000'), worstPrice: d('92150') }),
    );
    const profit = movedExit(BTC_PERP, MARK, LONG, waiting(trigger('take-profit', '110000')), d('105000'));
    expect(profit.type).toMatchObject({ trigger: 'take-profit', triggerPrice: '105000' });
    expect(movedExit(BTC_PERP, MARK, LONG, waiting(limit('110000')), d('105000.4')).type).toEqual(limit('105001'));
  });

  it('closes what the old one still had to, and no more than is held', () => {
    const size = (filled: string, held: string): string =>
      movedExit(BTC_PERP, MARK, { ...LONG, size: d(held) }, waiting(limit('110000'), filled), d('105000')).size;
    expect(size('0.0005', '0.002')).toBe('0.0015');
    expect(size('0', '0.0008')).toBe('0.0008');
    // A position worth less than an order still closes whole; a part of one does not.
    expect(size('0', '0.00005')).toBe('0.00005');
    expect(() => size('0.00195', '0.002')).toThrow(/at least 10 USDC/);
    expect(() => size('0.002', '0.002')).toThrow(/nothing left/);
  });

  it('refuses a price on the wrong side, the same price, and an order that closes nothing held', () => {
    const stop = waiting(trigger('stop', '95000'));
    expect(() => movedExit(BTC_PERP, MARK, LONG, stop, d('101000'))).toThrow('The stop must be below the price');
    expect(() => movedExit(BTC_PERP, MARK, LONG, stop, d('95000'))).toThrow('This is its price already');
    expect(() => movedExit(BTC_PERP, MARK, LONG, waiting(limit('110000')), d('110000'))).toThrow(/already/);
    const short = { side: 'short', size: d('0.002') } as const;
    expect(() => movedExit(BTC_PERP, MARK, short, stop, d('97000'))).toThrow(/does not close the position/);
    const trailing: OrderType = { kind: 'trailing', distance: { unit: 'bps', value: 100 }, activationPrice: null };
    expect(() => movedExit(BTC_PERP, MARK, LONG, waiting(trailing), d('97000'))).toThrow(/change price/);
  });
});

describe('movedEntry', () => {
  const entry = waiting(limit('95000'), '0', { side: 'buy', reduceOnly: false });
  const exits: TicketExit[] = [
    { intent: intent(trigger('stop', '90000')), withEntry: true },
    { intent: intent(trigger('take-profit', '99000')), withEntry: false },
  ];

  it('keeps its size and its exits', () => {
    const ticket = movedEntry(BTC_PERP, entry, exits, d('96000'));
    expect(ticket).toEqual({
      entry: { ...entry.intent, type: limit('96000') },
      exits,
      price: '96000',
      notional: '192',
    });
  });

  it('refuses a price past one of its exits, one already filling, and what is not a limit', () => {
    expect(() => movedEntry(BTC_PERP, entry, exits, d('89000'))).toThrow('The stop must be below the price');
    expect(() => movedEntry(BTC_PERP, entry, exits, d('99500'))).toThrow('The take profit must be above the price');
    expect(() => movedEntry(BTC_PERP, entry, exits, d('95000'))).toThrow(/already/);
    expect(() => movedEntry(BTC_PERP, { ...entry, filled: d('0.0001') }, exits, d('96000'))).toThrow(/has filled/);
    expect(() => movedEntry(BTC_PERP, waiting(limit('110000')), [], d('96000'))).toThrow(/Only a limit order/);
  });
});

function order(id: string, type: OrderType, change: Partial<Order> = {}): Order {
  return { ...newOrder(id, intent(type), 'native', AT), ...change };
}

describe('replacementStep', () => {
  const newStop = order('new', trigger('stop', '97000'));
  const newLimit = order('new', limit('105000'));

  it('sends a stop at once, anything else when the old one is over', () => {
    expect(goesOnFirst(newStop.intent.type)).toBe(true);
    expect(replacementStep(newStop, order('old', trigger('stop', '95000'), { status: 'open' }))).toBe('send');
    expect(replacementStep(newLimit, order('old', limit('110000'), { status: 'open' }))).toBe('wait');
    expect(replacementStep(newLimit, order('old', limit('110000'), { status: 'cancelled' }))).toBe('send');
  });

  it('drops it when the old one filled meanwhile, or is unknown', () => {
    const filled = { status: 'filled', filled: d('0.002') } as const;
    expect(replacementStep(newStop, order('old', trigger('stop', '95000'), filled))).toBe('drop');
    expect(replacementStep(newLimit, order('old', limit('110000'), filled))).toBe('drop');
    expect(replacementStep(newLimit, undefined)).toBe('drop');
    // Partly filled before the move: the new one is only for the rest.
    const rest = order('new', limit('105000'), { intent: intent(limit('105000'), { size: d('0.0015') }) });
    const part = { status: 'cancelled', filled: d('0.0005') } as const;
    expect(replacementStep(rest, order('old', limit('110000'), part))).toBe('send');
    expect(replacementStep(rest, order('old', limit('110000'), { ...part, filled: d('0.0006') }))).toBe('drop');
  });
});

describe('stopsToTakeOff', () => {
  const pair = (type: 'take-profit' | 'stop', next: Partial<Order>, old: Partial<Order>) => [
    { order: order('old', trigger(type, '95000'), old), replaces: null },
    { order: order('new', trigger(type, '97000'), next), replaces: 'old' },
  ];

  it('takes the old stop off once the new one is on the venue, or already did its work', () => {
    expect(stopsToTakeOff(pair('stop', { status: 'open' }, { status: 'open' }))).toEqual(['old']);
    expect(stopsToTakeOff(pair('stop', { status: 'filled' }, { status: 'open' }))).toEqual(['old']);
    expect(stopsToTakeOff(pair('stop', { status: 'submitted' }, { status: 'open' }))).toEqual([]);
    expect(stopsToTakeOff(pair('stop', { status: 'rejected' }, { status: 'open' }))).toEqual([]);
  });

  it('takes the new one off when the old one closed its part first', () => {
    const filled = { status: 'filled', filled: d('0.002') } as const;
    expect(stopsToTakeOff(pair('stop', { status: 'open' }, filled))).toEqual(['new']);
    expect(stopsToTakeOff(pair('stop', { status: 'cancelled' }, filled))).toEqual([]);
    expect(stopsToTakeOff(pair('stop', { status: 'open' }, { status: 'cancelled' }))).toEqual([]);
  });

  it('leaves alone what is not a stop, and replacements of orders long over', () => {
    expect(stopsToTakeOff(pair('take-profit', { status: 'open' }, { status: 'open' }))).toEqual([]);
    expect(stopsToTakeOff(pair('stop', { status: 'open' }, {}).slice(1))).toEqual([]);
  });
});
