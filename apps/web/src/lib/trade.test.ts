import type { TradeOrderView, VenueMarketView, VenuePositionView } from '@defigents/api-contract';
import { describe, expect, it } from 'vitest';
import {
  coinOf,
  estimateTicket,
  isLive,
  liquidationDistance,
  orderState,
  sizeFromCoins,
  sizeFromValue,
  ticketProblem,
  type TicketDraft,
} from './trade.ts';

const BTC: VenueMarketView = {
  market: 'venue:hyperliquid/perp:BTC',
  symbol: 'BTC',
  lot: '0.00001',
  price: { kind: 'significant', figures: 5, maxDecimals: 1 },
  minNotional: '10',
  maxLeverage: 20,
  mark: '100000',
};

const draft: TicketDraft = {
  side: 'buy',
  type: 'market',
  size: '0.001',
  price: '',
  leverage: 5,
  takeProfit: '',
  stopLoss: '',
};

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
    status: 'open',
    reason: null,
    cancelRequested: false,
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
    expect(check({ ...draft, takeProfit: '100500' })).toMatch(/take profit must be above/u);
    expect(check({ ...draft, stopLoss: '102000' })).toMatch(/stop loss must be below/u);
    expect(check({ ...draft, side: 'sell', takeProfit: '90000', stopLoss: '105000' })).toBeUndefined();
    expect(check({ ...draft, type: 'limit' })).toBe('Enter a size and a price');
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
  });
});
