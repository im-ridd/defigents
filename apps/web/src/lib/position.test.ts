import type { TradeOrderView, VenuePositionView } from '@defigents/api-contract';
import { describe, expect, it } from 'vitest';
import { closeShare, linkedExits, openedBy, partOf, pnlAt, positionFigures, roePercent, totalPnl } from './position.ts';

const BTC = 'venue:hyperliquid/perp:BTC';

const long: VenuePositionView = {
  market: BTC,
  side: 'long',
  size: '0.002',
  entryPrice: '95000',
  value: '200',
  unrealizedPnl: '10',
  leverage: '3',
  liquidationPrice: '70000',
};

let next = 0;
function order(over: Partial<TradeOrderView>): TradeOrderView {
  next += 1;
  return {
    id: `00000000-0000-4000-8000-${String(next).padStart(12, '0')}`,
    market: BTC,
    side: 'sell',
    size: '0.002',
    filled: '0',
    type: 'stop',
    price: null,
    triggerPrice: null,
    postOnly: false,
    reduceOnly: true,
    leverage: null,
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

describe('position figures (3-10)', () => {
  it('reads the gain on the margin as Hyperliquid does', () => {
    // Margin 95000 × 0.002 ÷ 3 = 63.33; 10 of it is 15.8%.
    expect(roePercent(long)?.toFixed(1)).toBe('15.8');
    expect(roePercent({ ...long, leverage: null })).toBeNull();
    expect(roePercent({ ...long, entryPrice: null })).toBeNull();
  });

  it('gives what an exit would make, for a long and a short', () => {
    expect(pnlAt('long', '95000', '105000', '0.001')).toBeCloseTo(10);
    expect(pnlAt('long', '95000', '92000', '0.002')).toBeCloseTo(-6);
    expect(pnlAt('short', '3500', '3400', '0.05')).toBeCloseTo(5);
    expect(pnlAt('long', null, '1', '1')).toBeNull();
  });

  it('links the live exits of the market, take profits first, without the engine carriers', () => {
    const trailing = order({ type: 'trailing', currentStop: '98500', trailing: null });
    const orders = [
      order({ type: 'stop', triggerPrice: '92000' }),
      order({ type: 'take-profit', triggerPrice: '110000', size: '0.001' }),
      order({ type: 'take-profit', triggerPrice: '105000', size: '0.001' }),
      trailing,
      // The stop the engine placed for the trailing exit: shown through it, not on its own.
      order({ type: 'stop', triggerPrice: '98500', managedBy: trailing.id }),
      order({ type: 'time-exit', closeAt: '2026-12-17T10:00:00.000Z' }),
      order({ type: 'take-profit', triggerPrice: '99000', status: 'filled' }),
      order({ type: 'stop', market: 'venue:hyperliquid/perp:ETH', triggerPrice: '3000' }),
      order({ type: 'limit', reduceOnly: false, side: 'buy', price: '90000' }),
    ];
    const exits = linkedExits(long, orders);
    expect(exits.map((e) => [e.kind, e.price])).toEqual([
      ['take-profit', '105000'],
      ['take-profit', '110000'],
      ['stop', '92000'],
      ['trailing', '98500'],
      ['time-exit', null],
    ]);
    expect(exits[0]?.pnl).toBeCloseTo(10);
    expect(exits[2]?.pnl).toBeCloseTo(-6);
    expect(exits[4]?.closeAt).toBe('2026-12-17T10:00:00.000Z');
  });

  it('weighs what the take profits aim for against what the stop would lose', () => {
    const figures = (...orders: TradeOrderView[]) => positionFigures(long, '100000', orders).riskReward;
    const stop = order({ type: 'stop', triggerPrice: '92000' });
    const first = order({ type: 'take-profit', triggerPrice: '105000', size: '0.001' });
    const second = order({ type: 'take-profit', triggerPrice: '110000', size: '0.001' });
    // Risk 3000 × 0.002 = 6; reward 10 + 15 = 25.
    const both = figures(stop, first, second);
    expect(both).toMatchObject({ stopPnl: -6, targetPnl: 25, targetShare: 100 });
    expect(both?.ratio).toBeCloseTo(25 / 6);
    expect(figures(stop, first)).toMatchObject({ targetPnl: 10, targetShare: 50 });
    // The stop nearest the price fires first; past the entry it locks a gain in, so there is no ratio.
    expect(figures(stop, first, order({ type: 'trailing', currentStop: '98500' }))).toMatchObject({
      stopPnl: 7,
      ratio: null,
    });
    expect(figures(stop)).toMatchObject({ stopPnl: -6, targetPnl: null, ratio: null });
    expect(figures(first)).toMatchObject({ stopPnl: null, ratio: null });
    expect(figures(order({ type: 'time-exit', closeAt: '2026-12-17T10:00:00.000Z' }))).toBeNull();
  });

  it('counts the lowest stop first for a short', () => {
    const short: VenuePositionView = { ...long, side: 'short' };
    const orders = [
      order({ side: 'buy', type: 'stop', triggerPrice: '99000' }),
      order({ side: 'buy', type: 'stop', triggerPrice: '97000' }),
      order({ side: 'buy', type: 'take-profit', triggerPrice: '89000' }),
    ];
    expect(positionFigures(short, '94000', orders).riskReward).toEqual({
      stopPnl: -4,
      targetPnl: 12,
      targetShare: 100,
      ratio: 3,
    });
  });

  it('after a part was closed, exits count only up to what is left', () => {
    const half: VenuePositionView = { ...long, size: '0.001' };
    const orders = [
      order({ type: 'stop', triggerPrice: '92000' }),
      order({ type: 'take-profit', triggerPrice: '105000', size: '0.001' }),
      order({ type: 'take-profit', triggerPrice: '110000', size: '0.001' }),
    ];
    const figures = positionFigures(half, '100000', orders);
    expect(figures.exits.find((e) => e.kind === 'stop')?.pnl).toBeCloseTo(-3);
    expect(figures.riskReward).toMatchObject({ stopPnl: -3, targetPnl: 10, targetShare: 100 });
  });

  it('reads the share to close, and how many coins it is', () => {
    expect(['50', ' 7 ', '100'].map(closeShare)).toEqual([50, 7, 100]);
    expect(['', '0', '101', '12.5', '-5', 'x'].map(closeShare)).toEqual([null, null, null, null, null, null]);
    expect(partOf('0.002', 50)).toBe('0.001');
    expect(partOf('0.00201', 100)).toBe('0.00201');
  });

  it('says who opened it from the latest entry filled on its side', () => {
    expect(openedBy(long, [])).toBeNull();
    expect(openedBy(long, [order({ type: 'market', reduceOnly: false, side: 'buy', status: 'filled' })])).toBe('user');
    expect(
      openedBy(long, [
        order({ type: 'market', reduceOnly: false, side: 'sell', status: 'filled', origin: 'guard' }),
        order({ type: 'market', reduceOnly: false, side: 'buy', status: 'rejected' }),
      ]),
    ).toBeNull();
  });

  it('puts the figures together, and sums the PnL of all positions', () => {
    const figures = positionFigures(long, '100000', []);
    expect(figures.liquidationDistance).toBeCloseTo(30);
    expect(figures.exits).toEqual([]);
    expect(totalPnl([long, { ...long, unrealizedPnl: '-4.2' }])).toBeCloseTo(5.8);
  });
});
