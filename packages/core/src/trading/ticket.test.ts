import { describe, expect, it } from 'vitest';
import { checkCloseAt, InvalidOrderError } from './exit-plan.ts';
import { buildTicket, closeTicket, protectPosition, ticketMandate } from './ticket.ts';
import { BTC, BTC_PERP, d } from './trading-fixtures.test-support.ts';

const MARK = d('100000');

describe('buildTicket', () => {
  it('makes a market buy with a worst price 1% above the mark, rounded to the venue', () => {
    const ticket = buildTicket(BTC_PERP, MARK, { side: 'buy', size: d('0.000234'), kind: 'market', reduceOnly: false });
    expect(ticket.entry).toMatchObject({
      market: BTC,
      side: 'buy',
      size: '0.00023',
      type: { kind: 'market', worstPrice: '101000' },
      reduceOnly: false,
    });
    expect(ticket.exits).toEqual([]);
    expect(ticket.notional).toBe('23.23');
  });

  it('makes a post-only limit sell with its take profit and stop as reduce-only triggers', () => {
    const ticket = buildTicket(BTC_PERP, MARK, {
      side: 'sell',
      size: d('0.001'),
      kind: 'limit',
      limitPrice: d('101234.56'),
      postOnly: true,
      takeProfits: [{ price: d('90000'), percent: 100 }],
      stopLosses: [{ price: d('110000'), percent: 100 }],
      reduceOnly: false,
    });
    expect(ticket.entry.type).toEqual({ kind: 'limit', price: '101235', timeInForce: 'post-only' });
    expect(ticket.exits).toMatchObject([
      {
        withEntry: true,
        intent: {
          side: 'buy',
          size: '0.001',
          reduceOnly: true,
          type: { kind: 'trigger', trigger: 'take-profit', triggerPrice: '90000', worstPrice: '94500' },
        },
      },
      {
        withEntry: true,
        intent: {
          side: 'buy',
          reduceOnly: true,
          type: { kind: 'trigger', trigger: 'stop', triggerPrice: '110000', worstPrice: '115500' },
        },
      },
    ]);
  });

  it('refuses exits on the wrong side of the price, sizes below the lot and a missing limit', () => {
    const buy = { side: 'buy' as const, size: d('0.001'), kind: 'market' as const, reduceOnly: false };
    expect(() => buildTicket(BTC_PERP, MARK, { ...buy, takeProfits: [{ price: d('99000'), percent: 100 }] })).toThrow(
      /above the price/,
    );
    expect(() => buildTicket(BTC_PERP, MARK, { ...buy, stopLosses: [{ price: d('101000'), percent: 100 }] })).toThrow(
      /below the price/,
    );
    expect(() => buildTicket(BTC_PERP, MARK, { ...buy, size: d('0.000001') })).toThrow(InvalidOrderError);
    expect(() => buildTicket(BTC_PERP, MARK, { ...buy, kind: 'limit' })).toThrow(/limit price/);
    expect(() =>
      buildTicket(BTC_PERP, MARK, { ...buy, reduceOnly: true, stopLosses: [{ price: d('90000'), percent: 100 }] }),
    ).toThrow(/closing order/);
  });

  it('splits the take profit in steps sent after the fill, the last one taking what is left', () => {
    const ticket = buildTicket(BTC_PERP, MARK, {
      side: 'buy',
      size: d('0.00101'),
      kind: 'market',
      reduceOnly: false,
      takeProfits: [
        { price: d('105000'), percent: 33 },
        { price: d('110000'), percent: 67 },
      ],
      stopLosses: [{ price: d('95000'), percent: 100 }],
    });
    expect(ticket.exits.map((e) => [e.intent.size, e.withEntry, e.intent.type.kind])).toEqual([
      ['0.00033', false, 'trigger'],
      ['0.00068', false, 'trigger'],
      ['0.00101', true, 'trigger'],
    ]);
  });

  it('closes only a part where asked, once the entry has filled', () => {
    const ticket = buildTicket(BTC_PERP, MARK, {
      side: 'buy',
      size: d('0.00101'),
      kind: 'market',
      reduceOnly: false,
      takeProfits: [{ price: d('105000'), percent: 50 }],
      stopLosses: [{ price: d('95000'), percent: 25 }],
    });
    // Each rounded down to the lot: nothing takes what is left.
    expect(ticket.exits.map((e) => [e.intent.size, e.withEntry])).toEqual([
      ['0.0005', false],
      ['0.00025', false],
    ]);
  });

  it('sends the stop reached last with the entry, for everything: never without one', () => {
    const steps = [
      { price: d('97000'), percent: 50 },
      { price: d('93000'), percent: 20 },
      { price: d('95000'), percent: 30 },
    ];
    const order = { size: d('0.001'), kind: 'market' as const, reduceOnly: false };
    const long = buildTicket(BTC_PERP, MARK, { ...order, side: 'buy', stopLosses: steps });
    const read = (exits: typeof long.exits) =>
      exits.map(({ intent, withEntry }) => [
        intent.type.kind === 'trigger' ? intent.type.triggerPrice : null,
        intent.size,
        withEntry,
      ]);
    expect(read(long.exits)).toEqual([
      ['97000', '0.0005', false],
      ['93000', '0.001', true],
      ['95000', '0.0003', false],
    ]);
    const above = steps.map((s, i) => ({ ...s, price: d(String(103000 + i * 1000)) }));
    const short = buildTicket(BTC_PERP, MARK, { ...order, side: 'sell', stopLosses: above });
    expect(short.exits.map((e) => e.withEntry)).toEqual([false, false, true]);
    // On a position already open each goes at once, for its own part.
    const open = protectPosition(BTC_PERP, MARK, { side: 'long', size: d('0.001') }, { stopLosses: steps });
    expect(open.map((e) => [e.intent.size, e.withEntry])).toEqual([
      ['0.0005', false],
      ['0.0002', false],
      ['0.0003', false],
    ]);
  });

  it('refuses steps that close more than everything, are too many or worth too little', () => {
    const buy = { side: 'buy' as const, size: d('0.001'), kind: 'market' as const, reduceOnly: false };
    const step = (price: string, percent: number) => ({ price: d(price), percent });
    expect(() =>
      buildTicket(BTC_PERP, MARK, { ...buy, takeProfits: [step('105000', 60), step('110000', 41)] }),
    ).toThrow(/take profit shares must be whole percents, 100% in all/);
    expect(() => buildTicket(BTC_PERP, MARK, { ...buy, stopLosses: [step('95000', 99.5)] })).toThrow(/stop shares/);
    expect(() => buildTicket(BTC_PERP, MARK, { ...buy, stopLosses: [step('95000', 10)] })).toThrow(
      /Each stop must be worth at least 10 USDC/,
    );
    expect(() => buildTicket(BTC_PERP, MARK, { ...buy, takeProfits: [step('105000', 95), step('110000', 5)] })).toThrow(
      /at least 10 USDC/,
    );
    const five = Array.from({ length: 5 }, (_, i) => step(String(105000 + i * 1000), 20));
    expect(() => buildTicket(BTC_PERP, MARK, { ...buy, size: d('0.01'), takeProfits: five })).toThrow(/At most 4/);
  });

  it('adds the exits the engine manages: trailing, break-even and a time exit', () => {
    const closeAt = new Date('2026-12-17T10:00:00Z');
    const ticket = buildTicket(BTC_PERP, MARK, {
      side: 'sell',
      size: d('0.001'),
      kind: 'market',
      reduceOnly: false,
      trailing: { distance: { unit: 'price', value: d('1500') }, activationPrice: d('98000.04') },
      breakevenAfterBps: 150,
      closeAt,
    });
    expect(ticket.exits).toMatchObject([
      {
        withEntry: false,
        intent: {
          side: 'buy',
          size: '0.001',
          reduceOnly: true,
          type: { kind: 'trailing', distance: { unit: 'price', value: '1500' }, activationPrice: '98000' },
        },
      },
      { withEntry: false, intent: { type: { kind: 'breakeven', afterGainBps: 150, offsetBps: 10 } } },
      { withEntry: false, intent: { type: { kind: 'time-exit', at: closeAt } } },
    ]);
  });

  it('refuses a trailing distance or a break-even gain out of bounds', () => {
    const buy = { side: 'buy' as const, size: d('0.001'), kind: 'market' as const, reduceOnly: false };
    expect(() => buildTicket(BTC_PERP, MARK, { ...buy, trailing: { distance: { unit: 'bps', value: 5 } } })).toThrow(
      /trailing distance/,
    );
    expect(() =>
      buildTicket(BTC_PERP, MARK, { ...buy, trailing: { distance: { unit: 'price', value: d('100000') } } }),
    ).toThrow(/trailing distance/);
    expect(() => buildTicket(BTC_PERP, MARK, { ...buy, breakevenAfterBps: 10 })).toThrow(/break-even/);
  });
});

describe('protectPosition', () => {
  it('makes exits for an open short, each on its own', () => {
    const exits = protectPosition(
      BTC_PERP,
      MARK,
      { side: 'short', size: d('0.002') },
      { stopLosses: [{ price: d('103000'), percent: 100 }], takeProfits: [{ price: d('95000'), percent: 100 }] },
    );
    expect(exits.map((e) => [e.intent.side, e.intent.size, e.withEntry])).toEqual([
      ['buy', '0.002', false],
      ['buy', '0.002', false],
    ]);
  });

  it('needs at least one exit, on the right side of the mark', () => {
    const long = { side: 'long' as const, size: d('0.002') };
    expect(() => protectPosition(BTC_PERP, MARK, long, {})).toThrow(/at least one exit/);
    expect(() => protectPosition(BTC_PERP, MARK, long, { stopLosses: [{ price: d('101000'), percent: 100 }] })).toThrow(
      /below the price/,
    );
  });
});

describe('closeTicket', () => {
  const mark = d('100000');
  const long = { side: 'long', size: d('0.002') } as const;

  it('closes the whole position by default, or a share rounded down to the lot', () => {
    expect(closeTicket(BTC_PERP, mark, long).entry).toMatchObject({
      side: 'sell',
      size: '0.002',
      reduceOnly: true,
      type: { kind: 'market', worstPrice: '99000' },
    });
    expect(closeTicket(BTC_PERP, mark, long, { percent: 50 }).entry.size).toBe('0.001');
    // 33% is 0.00066; the lot is 0.00001.
    expect(closeTicket(BTC_PERP, mark, { side: 'short', size: d('0.00201') }, { percent: 33 }).entry).toMatchObject({
      side: 'buy',
      size: '0.00066',
    });
  });

  it('waits for a price when one is given', () => {
    const ticket = closeTicket(BTC_PERP, mark, long, { percent: 50, limitPrice: d('104000.44') });
    expect(ticket.entry).toMatchObject({
      side: 'sell',
      size: '0.001',
      reduceOnly: true,
      type: { kind: 'limit', price: '104001', timeInForce: 'gtc' },
    });
    expect(() => closeTicket(BTC_PERP, mark, long, { limitPrice: d('0') })).toThrow(/limit price/);
  });

  it('refuses a part or a rest too small to trade, and a share out of range', () => {
    expect(() => closeTicket(BTC_PERP, mark, long, { percent: 4 })).toThrow(
      'The part to close must be worth at least 10 USDC',
    );
    expect(() => closeTicket(BTC_PERP, mark, long, { percent: 96 })).toThrow('close the whole position instead');
    // A position worth less than an order still closes whole.
    expect(closeTicket(BTC_PERP, mark, { side: 'long', size: d('0.00005') }).entry.size).toBe('0.00005');
    for (const percent of [0, 101, 12.5]) {
      expect(() => closeTicket(BTC_PERP, mark, long, { percent })).toThrow(InvalidOrderError);
    }
  });
});

describe('checkCloseAt', () => {
  const now = new Date('2026-12-16T10:00:00Z');
  it('takes a time between a minute and 30 days ahead', () => {
    expect(() => {
      checkCloseAt(new Date('2026-12-16T11:00:00Z'), now);
    }).not.toThrow();
    expect(() => {
      checkCloseAt(new Date('2026-12-16T10:00:30Z'), now);
    }).toThrow(InvalidOrderError);
    expect(() => {
      checkCloseAt(new Date('2027-02-16T10:00:00Z'), now);
    }).toThrow(InvalidOrderError);
  });
});

describe('ticketMandate', () => {
  it('allows this market, this side, up to this price and value, for this leverage only', () => {
    const ticket = buildTicket(BTC_PERP, MARK, { side: 'sell', size: d('0.001'), kind: 'market', reduceOnly: false });
    const expiresAt = new Date('2026-12-16T10:10:00Z');
    expect(ticketMandate('m-1', BTC_PERP, ticket, 5, expiresAt)).toEqual({
      kind: 'orders',
      id: 'm-1',
      venue: BTC_PERP.venue,
      markets: [{ asset: BTC, venueRef: '0', maxBuyPrice: null, minSellPrice: '99000' }],
      sides: ['sell'],
      maxOrderNotional: '99',
      maxTotalNotional: '99',
      maxLeverage: 5,
      crossMargin: false,
      reduceOnly: false,
      expiresAt,
    });
  });
});
