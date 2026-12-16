import { describe, expect, it } from 'vitest';
import { buildTicket, InvalidOrderError, ticketMandate } from './ticket.ts';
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
      takeProfit: d('90000'),
      stopLoss: d('110000'),
      reduceOnly: false,
    });
    expect(ticket.entry.type).toEqual({ kind: 'limit', price: '101235', timeInForce: 'post-only' });
    expect(ticket.exits).toEqual([
      expect.objectContaining({
        side: 'buy',
        reduceOnly: true,
        type: { kind: 'trigger', trigger: 'take-profit', triggerPrice: '90000', worstPrice: '94500' },
      }),
      expect.objectContaining({
        side: 'buy',
        reduceOnly: true,
        type: { kind: 'trigger', trigger: 'stop', triggerPrice: '110000', worstPrice: '115500' },
      }),
    ]);
  });

  it('refuses exits on the wrong side of the price, sizes below the lot and a missing limit', () => {
    const buy = { side: 'buy' as const, size: d('0.001'), kind: 'market' as const, reduceOnly: false };
    expect(() => buildTicket(BTC_PERP, MARK, { ...buy, takeProfit: d('99000') })).toThrow(/above the price/);
    expect(() => buildTicket(BTC_PERP, MARK, { ...buy, stopLoss: d('101000') })).toThrow(/below the price/);
    expect(() => buildTicket(BTC_PERP, MARK, { ...buy, size: d('0.000001') })).toThrow(InvalidOrderError);
    expect(() => buildTicket(BTC_PERP, MARK, { ...buy, kind: 'limit' })).toThrow(/limit price/);
    expect(() => buildTicket(BTC_PERP, MARK, { ...buy, reduceOnly: true, stopLoss: d('90000') })).toThrow(
      /closing order/,
    );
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
