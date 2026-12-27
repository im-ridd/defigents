import type { VenuePositionView } from '@defigents/api-contract';
import { describe, expect, it } from 'vitest';
import { combinedPosition, heldLeverage, sharesOfTicket, sharesTogether, startLeverage } from './combined-position.ts';
import { EMPTY_EXITS } from './exit-draft.ts';
import { liquidationPrice } from './ticket-outcome.ts';

const MAX = 20;
const priceOf = (long: boolean, entry: number, leverage: number): string =>
  String(liquidationPrice(long, entry, leverage, MAX));

const held: VenuePositionView = {
  market: 'venue:hyperliquid/perp:SOL',
  side: 'long',
  size: '0.1',
  entryPrice: '150',
  value: '15',
  unrealizedPnl: '0',
  leverage: '5',
  liquidationPrice: priceOf(true, 150, 5),
};
const order = { long: true, from: 140, size: 0.1, leverage: 5 };

describe('an order on a market with a position open', () => {
  it('adds up the sizes at the average price', () => {
    expect(combinedPosition(held, order, MAX)).toMatchObject({ change: 'added', side: 'long', size: 0.2, entry: 145 });
    // Three times as much at 140: the average moves towards it.
    expect(combinedPosition(held, { ...order, size: 0.3 }, MAX)?.entry).toBeCloseTo(142.5);
  });

  it('is liquidated, at one leverage, where one order at the average price would be', () => {
    expect(combinedPosition(held, order, MAX)?.liquidation).toBeCloseTo(Number(priceOf(true, 145, 5)));
    const short = { ...held, side: 'short' as const, liquidationPrice: priceOf(false, 150, 5) };
    expect(combinedPosition(short, { ...order, long: false }, MAX)?.liquidation).toBeCloseTo(
      Number(priceOf(false, 145, 5)),
    );
  });

  it('gives the nearer liquidation at another leverage, whatever the venue does with the margin', () => {
    // Higher: the venue may take margin away from the part held.
    expect(combinedPosition(held, { ...order, leverage: 10 }, MAX)?.liquidation).toBeCloseTo(
      Number(priceOf(true, 145, 10)),
    );
    // Lower: it may not add any to it.
    const lower = combinedPosition(held, { ...order, leverage: 2 }, MAX)?.liquidation ?? 0;
    expect(lower).toBeCloseTo((Number(priceOf(true, 150, 5)) + Number(priceOf(true, 140, 2))) / 2);
    expect(lower).toBeGreaterThan(Number(priceOf(true, 145, 2)));
  });

  it('keeps the margin of each part where the leverage is of the order alone', () => {
    const own = combinedPosition(held, { ...order, leverage: 10, ownMargin: true }, MAX)?.liquidation;
    expect(own).toBeCloseTo((Number(priceOf(true, 150, 5)) + Number(priceOf(true, 140, 10))) / 2);
  });

  it('has no liquidation for a long at 1x, and no figures without an entry', () => {
    const safe = { ...held, leverage: '1', liquidationPrice: null };
    expect(combinedPosition(safe, { ...order, leverage: 1 }, MAX)?.liquidation).toBeNull();
    expect(combinedPosition({ ...held, entryPrice: null }, order, MAX)).toMatchObject({
      size: 0.2,
      entry: null,
      liquidation: null,
    });
  });

  it('takes from a position held the other way, closes it, or opens the rest beyond it', () => {
    const against = { ...order, long: false };
    const reduced = combinedPosition({ ...held, size: '0.3' }, against, MAX);
    expect(reduced).toMatchObject({ change: 'reduced', side: 'long', size: 0.2, entry: 150 });
    expect(reduced?.liquidation).toBeCloseTo(Number(held.liquidationPrice));
    expect(combinedPosition(held, against, MAX)).toMatchObject({ change: 'closed', size: 0, liquidation: null });
    const flipped = combinedPosition(held, { ...against, size: 0.4 }, MAX);
    expect(flipped).toMatchObject({ change: 'flipped', side: 'short', size: 0.3, entry: 140 });
    expect(flipped?.liquidation).toBeCloseTo(Number(priceOf(false, 140, 5)));
  });

  it('says nothing before a size and a price', () => {
    expect(combinedPosition(held, { ...order, size: 0 }, MAX)).toBeNull();
    expect(combinedPosition(held, { ...order, from: Number.NaN }, MAX)).toBeNull();
  });

  it('starts from the leverage of the position, under the most of the market', () => {
    expect(startLeverage(held, 3, MAX)).toBe(5);
    expect(startLeverage(undefined, 3, MAX)).toBe(3);
    expect(startLeverage(undefined, 3, 2)).toBe(2);
    expect(heldLeverage({ leverage: null })).toBeNull();
    expect(heldLeverage({ leverage: '4.98' })).toBe(5);
  });
});

describe('what the exits close once the order is in', () => {
  const all = { target: 100, stop: 100 };
  const none = { target: 0, stop: 0 };

  it('weighs the exits held and those of the order by size', () => {
    expect(sharesTogether({ size: 0.1, closed: all }, { size: 0.1, closed: all })).toEqual(all);
    expect(sharesTogether({ size: 0.1, closed: all }, { size: 0.1, closed: none })).toEqual({ target: 50, stop: 50 });
    expect(sharesTogether({ size: 0.3, closed: { target: 0, stop: 100 } }, { size: 0.1, closed: none })).toEqual({
      target: 0,
      stop: 75,
    });
  });

  it('covers what is added with an exit that grows', () => {
    const grown = { size: 0.1, closed: all, grows: { target: false, stop: true } };
    expect(sharesTogether(grown, { size: 0.1, closed: none })).toEqual({ target: 50, stop: 100 });
  });

  it('counts a trailing stop for the whole order, unless it waits for a price', () => {
    const outcome = { takeProfits: [{ price: 160, percent: 50, pnl: 1 }], stops: [] };
    const trailing = { ...EMPTY_EXITS.trailing, on: true, value: '1' };
    expect(sharesOfTicket(outcome, EMPTY_EXITS)).toEqual({ target: 50, stop: 0 });
    expect(sharesOfTicket(outcome, { trailing })).toEqual({ target: 50, stop: 100 });
    expect(sharesOfTicket(outcome, { trailing: { ...trailing, activation: '155' } })).toEqual({ target: 50, stop: 0 });
  });
});
