import type { TradeOrderView, VenueMarketView, VenuePositionView } from '@defigents/api-contract';
import { describe, expect, it } from 'vitest';
import {
  closedShares,
  closeShare,
  growing,
  exitSides,
  linkedExits,
  openedBy,
  partOf,
  pnlAt,
  positionFigures,
  positionFrame,
  roePercent,
  totalPnl,
} from './position.ts';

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
    replaces: null,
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

describe('exits for all of a position where they also close what is added (Imperial)', () => {
  const market = 'venue:imperial/perp:BTC';
  const at = (minute: number): string => `2026-12-27T10:${String(minute).padStart(2, '0')}:00.000Z`;
  const here = (over: Partial<TradeOrderView>): TradeOrderView => order({ market, triggerPrice: '90000', ...over });
  const entry = (minute: number, size: string): TradeOrderView =>
    here({
      type: 'market',
      side: 'buy',
      reduceOnly: false,
      status: 'filled',
      size,
      filled: size,
      createdAt: at(minute),
    });
  const held = { ...long, market, size: '0.003' };
  const first = entry(0, '0.002');
  const added = entry(5, '0.001');

  it('counts a stop set for all there was, and not one for a part', () => {
    const whole = here({ size: '0.002', createdAt: at(1) });
    const exits = linkedExits(held, [added, whole, first]);
    expect(exits).toMatchObject([{ size: '0.003', share: 100, grows: true }]);
    expect(growing(exits)).toEqual({ target: false, stop: true });
    const part = here({ size: '0.001', createdAt: at(1) });
    expect(linkedExits(held, [added, part, first])).toMatchObject([{ size: '0.001', share: 33, grows: false }]);
  });

  it('counts back what was closed since, the exits sent with an order that adds, and a break-even stop', () => {
    // A half stop, then a third closed: it is not for all because it now has the size of what is left.
    const closed = here({ type: 'market', status: 'filled', size: '0.001', filled: '0.001', createdAt: at(4) });
    const half = here({ size: '0.0015', createdAt: at(1) });
    expect(linkedExits({ ...held, size: '0.0015' }, [closed, half])).toMatchObject([{ grows: false }]);
    const withAdded = here({ size: '0.001', createdAt: at(5), parentId: added.id });
    expect(linkedExits(held, [withAdded, added, first])).toMatchObject([{ size: '0.001', grows: false }]);
    const breakeven = here({ type: 'breakeven', size: '0.002', createdAt: at(1) });
    expect(linkedExits(held, [added, breakeven, first])).toMatchObject([{ grows: false }]);
  });

  it('keeps every exit at its size on the other venues', () => {
    const orders = [added, here({ size: '0.002', createdAt: at(1) }), first].map((o) => ({ ...o, market: BTC }));
    expect(linkedExits({ ...held, market: BTC }, orders)).toMatchObject([{ size: '0.002', share: 67, grows: false }]);
  });
});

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

  it('links the live exits of the market, take profits first, each in the order it comes', () => {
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
      ['trailing', '98500'],
      ['stop', '92000'],
      ['time-exit', null],
    ]);
    expect(exits[0]?.pnl).toBeCloseTo(10);
    expect(exits[2]?.pnl).toBeCloseTo(7);
    // Behind a stop that closes everything: it has something to do only once that one is gone.
    expect(exits[3]).toMatchObject({ idle: true, share: 100 });
    expect(exits[3]?.pnl).toBeCloseTo(-6);
    expect(exits[4]?.closeAt).toBe('2026-12-17T10:00:00.000Z');
    const { stops, targets, timed } = exitSides(exits);
    expect(targets.map((e) => e.price)).toEqual(['105000', '110000']);
    expect(stops.map((e) => e.price)).toEqual(['98500', '92000']);
    expect(timed).toEqual([exits[4]]);
  });

  it('weighs what the take profits aim for against what the stop would lose', () => {
    const figures = (...orders: TradeOrderView[]) => positionFigures(long, '100000', orders).riskReward;
    const stop = order({ type: 'stop', triggerPrice: '92000' });
    const first = order({ type: 'take-profit', triggerPrice: '105000', size: '0.001' });
    const second = order({ type: 'take-profit', triggerPrice: '110000', size: '0.001' });
    // Risk 3000 × 0.002 = 6; reward 10 + 15 = 25.
    const both = figures(stop, first, second);
    expect(both).toMatchObject({ stopPnl: -6, stopShare: 100, targetPnl: 25, targetShare: 100 });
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
      stopShare: 100,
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

  it('adds up more stops, each for what the ones before it leave (Agents 8-4d)', () => {
    // Opened with stops for half each: the last one went with the entry, for all that is left.
    const stops = [
      order({ type: 'stop', triggerPrice: '90000', size: '0.002' }),
      order({ type: 'stop', triggerPrice: '93000', size: '0.001' }),
    ];
    const target = order({ type: 'take-profit', triggerPrice: '102000' });
    const { exits, riskReward } = positionFigures(long, '100000', [...stops, target]);
    expect(exits.map((e) => [e.price, e.share, e.idle])).toEqual([
      ['102000', 100, false],
      ['93000', 50, false],
      ['90000', 50, false],
    ]);
    // 2 + 5 lost for 14 gained.
    expect(riskReward).toMatchObject({ stopPnl: -7, stopShare: 100, ratio: 2 });
  });

  it('says how much of the position has no stop, and gives no ratio then', () => {
    const half = order({ type: 'stop', triggerPrice: '93000', size: '0.001' });
    const target = order({ type: 'take-profit', triggerPrice: '102000' });
    const { exits, riskReward } = positionFigures(long, '100000', [half, target]);
    expect(closedShares(long, exits)).toEqual({ target: 100, stop: 50 });
    expect(riskReward).toMatchObject({ stopPnl: -2, stopShare: 50, ratio: null });
    expect(closedShares(long, [])).toEqual({ target: 0, stop: 0 });
  });

  it('counts a limit that closes among the take profits', () => {
    const limit = order({ type: 'limit', price: '101000', size: '0.001' });
    const [exit] = linkedExits(long, [limit]);
    expect(exit).toMatchObject({ kind: 'limit', price: '101000', share: 50, movable: true, pnl: 6 });
  });

  it('leaves out exits being taken off, moved, or waiting for another entry', () => {
    const entry = order({ type: 'limit', side: 'buy', reduceOnly: false, price: '90000' });
    const old = order({ type: 'stop', triggerPrice: '92000' });
    const next = order({ type: 'stop', triggerPrice: '94000', replaces: old.id, status: 'pending' });
    const exits = linkedExits(long, [
      next,
      old,
      order({ type: 'stop', triggerPrice: '91000', cancelRequested: true }),
      order({ type: 'stop', triggerPrice: '85000', parentId: entry.id }),
      entry,
    ]);
    expect(exits.map((e) => [e.price, e.moving, e.movable])).toEqual([['94000', true, false]]);
  });

  it('measures new exits from the entry, against the price now', () => {
    const market: VenueMarketView = {
      market: BTC,
      symbol: 'BTC',
      lot: '0.00001',
      price: { kind: 'significant', figures: 5, maxDecimals: 1 },
      minNotional: '10',
      maxLeverage: 20,
      closeOnly: null,
      mark: '100000',
    };
    expect(positionFrame(long, market)).toMatchObject({ long: true, from: 95_000, now: 100_000, size: 0.002 });
    expect(positionFrame({ ...long, entryPrice: null }, market)?.from).toBe(100_000);
    expect(positionFrame(long, { ...market, mark: null })).toBeNull();
    expect(positionFrame(long, undefined)).toBeNull();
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
