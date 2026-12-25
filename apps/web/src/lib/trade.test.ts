import type { TradeOrderView, VenueMarketView, VenuePositionView } from '@defigents/api-contract';
import { describe, expect, it } from 'vitest';
import {
  bpsOf,
  coinOf,
  EMPTY_EXITS,
  endReason,
  estimateTicket,
  exitsOf,
  groupOrders,
  isLive,
  latencyText,
  liquidationDistance,
  orderDetail,
  orderState,
  sizeFromCoins,
  sizeFromValue,
  marginNeeded,
  ticketProblem,
  type ExitDraft,
  type TicketDraft,
} from './trade.ts';

const BTC: VenueMarketView = {
  market: 'venue:hyperliquid/perp:BTC',
  symbol: 'BTC',
  lot: '0.00001',
  price: { kind: 'significant', figures: 5, maxDecimals: 1 },
  minNotional: '10',
  maxLeverage: 20,
  closeOnly: null,
  mark: '100000',
};

const draft: TicketDraft = {
  side: 'buy',
  type: 'market',
  size: '0.001',
  price: '',
  leverage: 5,
  exits: EMPTY_EXITS,
};

function withExits(change: Partial<ExitDraft>, base: TicketDraft = draft): TicketDraft {
  return { ...base, exits: { ...EMPTY_EXITS, ...change } };
}

const tp = (price: string, percent = '100') => ({ id: `tp-${price}`, price, percent });

function order(over: Partial<TradeOrderView>): TradeOrderView {
  return {
    id: '00000000-0000-4000-8000-000000000001',
    market: BTC.market,
    side: 'buy',
    size: '0.001',
    filled: '0',
    type: 'limit',
    price: '90000',
    triggerPrice: null,
    postOnly: false,
    reduceOnly: false,
    leverage: 2,
    parentId: null,
    managedBy: null,
    trailing: null,
    breakevenAfterBps: null,
    closeAt: null,
    currentStop: null,
    sendMs: null,
    triggerMs: null,
    status: 'open',
    reason: null,
    cancelRequested: false,
    origin: 'user',
    createdAt: '2026-12-16T10:00:00.000Z',
    updatedAt: '2026-12-16T10:00:00.000Z',
    ...over,
  };
}

describe('trade sizes', () => {
  it('turns a USDC value into coins, cut down to the lot, exactly', () => {
    expect(sizeFromValue('100', '100000', '0.00001')).toBe('0.001');
    expect(sizeFromValue('99.99', '100000', '0.00001')).toBe('0.00099');
    expect(sizeFromValue('50', '3.1234', '1')).toBe('16');
    expect(sizeFromValue('0.5', '100000', '0.00001')).toBeNull();
    expect(sizeFromValue('abc', '100000', '0.00001')).toBeNull();
  });

  it('cuts typed coins to the lot', () => {
    expect(sizeFromCoins('0.0012345', '0.00001')).toBe('0.00123');
    expect(sizeFromCoins('12.7', '1')).toBe('12');
    expect(sizeFromCoins('0.000001', '0.00001')).toBeNull();
    expect(sizeFromCoins('-1', '1')).toBeNull();
  });

  it('reads the coin of a market', () => {
    expect(coinOf('venue:hyperliquid/perp:BTC')).toBe('BTC');
  });
});

describe('the ticket before it is sent', () => {
  it('estimates a market order at the mark moved by the slippage, and its margin', () => {
    const estimate = estimateTicket(draft, '100000', 100);
    expect(estimate?.price).toBeCloseTo(101_000);
    expect(estimate?.value).toBeCloseTo(101);
    expect(estimate?.margin).toBeCloseTo(20.2);
    // Expected at the mark: the 1% is only the worst it accepts.
    expect(estimate?.expected).toBe(100_000);
    expect(estimate?.expectedValue).toBeCloseTo(100);
    expect(estimate?.expectedMargin).toBeCloseTo(20);
    expect(estimateTicket({ ...draft, type: 'limit', price: '95000' }, '100000', 100)?.expected).toBe(95_000);
    expect(estimateTicket({ ...draft, side: 'sell' }, '100000', 100)?.price).toBeCloseTo(99_000);
    expect(estimateTicket({ ...draft, type: 'limit', price: '95000' }, '100000', 100)?.price).toBe(95_000);
    expect(estimateTicket({ ...draft, size: '' }, '100000', 100)).toBeNull();
  });

  it('says what stops an order: value out of the caps, exits on the wrong side', () => {
    const check = (d: TicketDraft): string | undefined =>
      ticketProblem(d, BTC, estimateTicket(d, '100000', 100), '500');
    expect(check(draft)).toBeUndefined();
    expect(check({ ...draft, size: '0.00005' })).toMatch(/at least 10/u);
    expect(check({ ...draft, size: '0.01' })).toMatch(/at most 500/u);
    expect(check(withExits({ takeProfits: [tp('99500')] }))).toMatch(/take profit must be above/u);
    expect(check(withExits({ stopLoss: '100500' }))).toMatch(/stop loss must be below/u);
    expect(
      check(withExits({ takeProfits: [tp('90000')], stopLoss: '105000' }, { ...draft, side: 'sell' })),
    ).toBeUndefined();
    expect(check({ ...draft, type: 'limit' })).toBe('Enter a size and a price');
  });

  it('asks for the margin the order takes, none for what closes a position held the other way (3-10g)', () => {
    const estimate = estimateTicket(draft, '100000', 100);
    if (estimate === null) throw new Error('no estimate');
    const short = { side: 'short' as const, size: '0.0006', leverage: '3' };
    expect(marginNeeded(draft, estimate, undefined)).toBeCloseTo(20.2);
    expect(marginNeeded(draft, estimate, short)).toBeCloseTo(8.08);
    expect(marginNeeded(draft, estimate, { side: 'short', size: '0.01' })).toBe(0);
    expect(marginNeeded(draft, estimate, { side: 'long', size: '0.01' })).toBeCloseTo(20.2);
    const funded = (free: string, position?: typeof short) =>
      ticketProblem(draft, BTC, estimate, '500', { free, position, leverageOnlyUp: false });
    expect(funded('25')).toBeUndefined();
    expect(funded('10')).toMatch(/^Needs about \$20\.20 of margin and \$10\.00 is free/u);
    expect(funded('10', short)).toBeUndefined();
  });

  it('asks for at least the leverage of the position held, where it can only go up (Agents 8-4)', () => {
    const estimate = estimateTicket(draft, '100000', 100);
    const held = (leverage: string | null, leverageOnlyUp: boolean) =>
      ticketProblem(draft, BTC, estimate, '500', {
        free: '100',
        position: { side: 'long', size: '0.001', leverage },
        leverageOnlyUp,
      });
    expect(held('8', true)).toMatch(/at least 8x/u);
    expect(held('8', false)).toBeUndefined();
    expect(held('5', true)).toBeUndefined();
    expect(held(null, true)).toBeUndefined();
  });
});

describe('exits', () => {
  const now = new Date('2026-12-16T10:00:00Z');
  const check = (change: Partial<ExitDraft>, long = true) => exitsOf({ ...EMPTY_EXITS, ...change }, long, 100_000, now);

  it('reads percents in basis points, two decimals at most', () => {
    expect(bpsOf('1.5')).toBe(150);
    expect(bpsOf('0.25')).toBe(25);
    expect(bpsOf('0.125')).toBeNull();
    expect(bpsOf('x')).toBeNull();
  });

  it('turns the typed exits into what the API takes', () => {
    const closeAt = '2026-12-16T12:00';
    expect(
      check({
        takeProfits: [tp('105000', '40'), tp('110000', '60'), tp('', '0')],
        stopLoss: '95000',
        trailing: { on: true, unit: 'percent', value: '1.5', activation: '102000' },
        breakeven: { on: true, percent: '1' },
        closeAt: { on: true, at: closeAt },
      }),
    ).toEqual({
      value: {
        takeProfits: [
          { price: '105000', percent: 40 },
          { price: '110000', percent: 60 },
        ],
        stopLoss: '95000',
        trailing: { unit: 'bps', value: 150, activationPrice: '102000' },
        breakevenAfterBps: 100,
        closeAt: new Date(closeAt).toISOString(),
      },
    });
    expect(check({})).toEqual({ value: {} });
    expect(check({ trailing: { on: true, unit: 'usdc', value: '1500', activation: '' } })).toEqual({
      value: { trailing: { unit: 'price', value: '1500' } },
    });
  });

  it('says what is wrong with them', () => {
    const problem = (change: Partial<ExitDraft>, long = true) => {
      const result = check(change, long);
      return 'problem' in result ? result.problem : undefined;
    };
    expect(problem({ takeProfits: [tp('105000', '50'), tp('110000', '40')] })).toMatch(/add up to 100/u);
    expect(problem({ takeProfits: [tp('105000')] }, false)).toMatch(/below the price/u);
    expect(problem({ trailing: { on: true, unit: 'percent', value: '0.05', activation: '' } })).toMatch(/0.1%/u);
    expect(problem({ trailing: { on: true, unit: 'usdc', value: '100000', activation: '' } })).toMatch(
      /below the price/u,
    );
    expect(problem({ breakeven: { on: true, percent: '0.1' } })).toMatch(/break-even/u);
    expect(problem({ closeAt: { on: true, at: '2026-12-16T09:00' } })).toMatch(/closing time/u);
  });
});

describe('positions and orders', () => {
  const position: VenuePositionView = {
    market: BTC.market,
    side: 'long',
    size: '0.002',
    entryPrice: '95000',
    value: '200',
    unrealizedPnl: '10',
    leverage: '3',
    liquidationPrice: '70000',
  };

  it('measures the distance to liquidation from the mark', () => {
    expect(liquidationDistance(position, '100000')).toBeCloseTo(30);
    expect(liquidationDistance({ ...position, side: 'short', liquidationPrice: '120000' }, '100000')).toBeCloseTo(20);
    expect(liquidationDistance({ ...position, liquidationPrice: null }, '100000')).toBeNull();
    expect(liquidationDistance(position, undefined)).toBeNull();
  });

  it('tells live orders and how they read', () => {
    expect(isLive(order({ status: 'unknown' }))).toBe(true);
    expect(isLive(order({ status: 'filled' }))).toBe(false);
    expect(orderState(order({ cancelRequested: true }))).toEqual({ label: 'Cancelling', tone: 'warn' });
    expect(orderState(order({ type: 'stop' })).label).toBe('Waiting');
    expect(orderState(order({ status: 'rejected' })).tone).toBe('bad');
    expect(orderState(order({ type: 'trailing', price: null })).label).toBe('Watching');
    expect(orderState(order({ status: 'pending', managedBy: order({}).id })).label).toBe('After the fill');
  });

  it('says why an order ended, a lost one in plain words', () => {
    expect(endReason(order({ status: 'open', reason: 'later' }))).toBe('');
    expect(endReason(order({ status: 'filled' }))).toBe('');
    expect(endReason(order({ status: 'rejected', reason: 'Insufficient margin' }))).toBe('Insufficient margin');
    expect(endReason(order({ status: 'rejected', reason: 'never-arrived' }))).toBe(
      'no answer to the send, and the venue does not list it',
    );
  });

  it('describes the exits the engine keeps, with where their stop is now', () => {
    const trailing = order({
      type: 'trailing',
      price: null,
      trailing: { unit: 'bps', value: '150', activationPrice: '102000' },
      currentStop: '100470',
    });
    expect(orderDetail(trailing)).toBe('1.5% behind from $102,000 · stop now $100,470');
    expect(orderDetail(order({ type: 'breakeven', price: null, breakevenAfterBps: 100 }))).toBe('after +1%');
    expect(orderDetail(order({ type: 'stop', triggerPrice: '95000' }))).toBe('at $95,000');
  });

  it('folds the stops the engine placed into their exit, with the latest timings', () => {
    const exit = order({ id: 'e', type: 'trailing', price: null });
    const newest = order({ id: 'c2', managedBy: 'e', sendMs: 310, triggerMs: 820 });
    const older = order({ id: 'c1', managedBy: 'e', status: 'filled' });
    const step = order({ id: 's', managedBy: 'entry', type: 'take-profit' });
    const { rows, latestCarrier } = groupOrders([newest, exit, older, step]);
    expect(rows.map((o) => o.id)).toEqual(['e', 's']);
    expect(latestCarrier.get('e')?.id).toBe('c2');
    expect(latencyText(newest)).toBe('triggered → sent 0.82 s · answered in 0.31 s');
    expect(latencyText(exit)).toBe('');
  });
});
