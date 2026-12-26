import { describe, expect, it } from 'vitest';
import type { HistoryFill } from './closed-positions.ts';
import { fillCause, orderCause, positionNews, type FillSource, type PositionNews } from './position-news.ts';
import { BTC, d, fill } from './trading-fixtures.test-support.ts';

const trade = (side: 'buy' | 'sell', size: string, price: string, fee = '0', closedPnl = '0'): HistoryFill => ({
  ...fill(side, size, price, fee),
  orderId: undefined,
  kind: 'trade',
  closedPnl: d(closedPnl),
});

interface Told {
  readonly reduceOnly?: boolean;
  readonly held?: string;
}

function news(fills: readonly HistoryFill[], own: readonly HistoryFill[], told: Told = {}): PositionNews | null {
  return positionNews(fills, [], {
    fillIds: new Set(own.map((f) => f.id)),
    reduceOnly: told.reduceOnly ?? false,
    held: d(told.held ?? '0'),
  });
}

describe('positionNews', () => {
  it('tells a position opened, at the average price of its trades', () => {
    const fills = [trade('buy', '1', '100'), trade('buy', '3', '104')];
    expect(news(fills, fills)).toEqual({
      change: 'opened',
      side: 'long',
      size: '4',
      price: '103',
      left: '4',
      net: null,
    });
  });

  it('tells a position grown, on either side', () => {
    const fills = [trade('sell', '1', '100'), trade('sell', '2', '90')];
    expect(news(fills, fills.slice(1))).toMatchObject({ change: 'increased', side: 'short', size: '2', left: '3' });
  });

  it('gives the result of the part closed, fees paid', () => {
    const fills = [trade('buy', '2', '100', '0.2'), trade('sell', '1', '110', '0.11', '10')];
    expect(news(fills, fills.slice(1), { reduceOnly: true, held: '1' })).toEqual({
      change: 'reduced',
      side: 'long',
      size: '1',
      price: '110',
      left: '1',
      net: '9.89',
    });
  });

  it('gives the result of the whole position when it closes: both halves, every fee, the funding', () => {
    const fills = [
      trade('buy', '2', '100', '0.2'),
      trade('sell', '1', '110', '0.11', '10'),
      trade('sell', '1', '90', '0.09', '-10'),
    ];
    const last = fills.at(-1);
    const paid = [{ market: BTC, at: fills[1]?.at ?? new Date(), amount: d('-0.05') }];
    const told = positionNews(fills, paid, {
      fillIds: new Set(last === undefined ? [] : [last.id]),
      reduceOnly: true,
      held: d('0'),
    });
    expect(told).toMatchObject({ change: 'closed', side: 'long', size: '1', left: '0', net: '-0.45' });
  });

  it('tells a position turned the other way, with the result of the one before', () => {
    const fills = [trade('buy', '1', '100'), trade('sell', '3', '110', '0', '10')];
    expect(news(fills, fills.slice(1))).toMatchObject({ change: 'reversed', side: 'short', left: '2', net: '10' });
  });

  it('looks only at what came before the order, not at the trades after it', () => {
    const fills = [trade('buy', '1', '100'), trade('sell', '1', '110', '0', '10'), trade('buy', '5', '120')];
    expect(news(fills, fills.slice(0, 1))).toMatchObject({ change: 'opened', left: '1' });
    expect(news(fills, fills.slice(1, 2))).toMatchObject({ change: 'closed', net: '10' });
  });

  it('trusts the venue for a close of a position the app never saw opened', () => {
    const closing = [trade('sell', '1', '110', '0.1', '10')];
    expect(news(closing, closing, { reduceOnly: true, held: '0' })).toMatchObject({
      change: 'closed',
      side: 'long',
      left: '0',
      net: '9.9',
    });
    expect(news(closing, closing, { reduceOnly: true, held: '2' })).toMatchObject({ change: 'reduced', left: '2' });
  });

  it('has nothing to tell without trades of the order', () => {
    expect(news([trade('buy', '1', '100')], [])).toBeNull();
  });
});

describe('orderCause', () => {
  const source = (over: Partial<FillSource>): FillSource => ({
    origin: 'user',
    type: 'market',
    trigger: null,
    manager: null,
    ...over,
  });

  it('names an order by how it was sent', () => {
    expect(orderCause(source({}))).toBe('market');
    expect(orderCause(source({ type: 'limit' }))).toBe('limit');
    expect(orderCause(source({ type: 'trigger', trigger: 'take-profit' }))).toBe('take-profit');
    expect(orderCause(source({ type: 'trigger', trigger: 'stop' }))).toBe('stop');
    expect(orderCause(source({ type: 'twap' }))).toBe('market');
  });

  it('names the exit the engine kept, not the stop it placed for it', () => {
    expect(orderCause(source({ type: 'trigger', trigger: 'stop', manager: 'trailing' }))).toBe('trailing');
    expect(orderCause(source({ manager: 'time-exit' }))).toBe('time-exit');
    expect(orderCause(source({ manager: 'limit' }))).toBe('market');
  });

  it('names who asked for it when it was not a choice', () => {
    expect(orderCause(source({ origin: 'flatten' }))).toBe('flatten');
    expect(orderCause(source({ origin: 'guard' }))).toBe('guard');
  });

  it('a trade the venue made comes before its order; one of nobody has no cause', () => {
    expect(fillCause('liquidation', source({}))).toBe('liquidation');
    expect(fillCause('adl', undefined)).toBe('adl');
    expect(fillCause('trade', source({ type: 'limit' }))).toBe('limit');
    expect(fillCause('trade', undefined)).toBeNull();
  });
});
