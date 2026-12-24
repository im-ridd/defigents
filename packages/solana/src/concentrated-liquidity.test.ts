import { describe, expect, it } from 'vitest';
import { amountsAt, collectable, growthInside, isInRange, sqrtPriceAtTick } from './concentrated-liquidity.ts';

const FULL = 1n << 128n;
const PER_UNIT = 1n << 64n;
const range = { lower: -1000, upper: 1000 };

describe('concentrated liquidity', () => {
  // The values of Orca's own library (@orca-so/whirlpools-core), first and last tick included: it
  // rounds the steps of its table, so the two may part after seventeen digits.
  it.each([
    [0, 18446744073709551616n],
    [1, 18447666387855959850n],
    [-1, 18445821805675392311n],
    [-28290, 4483744854293067847n],
    [200000, 406113483393643373014939n],
    [443636, 79226673515401279992447579055n],
    [-443636, 4295048016n],
  ])('gives the square root of the price at tick %d', (tick, price) => {
    const difference = sqrtPriceAtTick(tick) - price;
    expect((difference < 0n ? -difference : difference) * 10n ** 17n).toBeLessThan(price);
  });

  it.each([
    [-2000, 100036665958n, 0n],
    [-1000, 100036665958n, 0n],
    [0, 48768197581n, 48768197581n],
    [500, 24079328666n, 74082036548n],
    [1000, 0n, 100036665958n],
    [2000, 0n, 100036665958n],
  ])('splits a position between the two tokens at tick %d, as the same library', (tick, a, b) => {
    expect(amountsAt(1_000_000_000_000n, sqrtPriceAtTick(tick), range)).toEqual({ a, b });
  });

  it('counts the lower tick in the range and the upper one out of it', () => {
    expect([-1001, -1000, 999, 1000].map((tick) => isInRange(tick, range))).toEqual([false, true, true, false]);
  });

  it('tells what was earned inside the range from what was earned beyond its ends', () => {
    const growth = { global: 10n, beyondLower: 1n, beyondUpper: 2n };
    expect(growthInside(0, range, growth)).toBe(7n);
    // Below the range the lower tick counts what is above it, over the range the upper one what is under it.
    expect(growthInside(-1500, range, { ...growth, beyondLower: 9n })).toBe(7n);
    expect(growthInside(1500, range, { ...growth, beyondUpper: 8n })).toBe(7n);
  });

  it('goes on when a counter is full and starts again from zero', () => {
    // 5 after the end of the counter, with the lower tick crossed 3 before it.
    expect(growthInside(0, range, { global: 5n, beyondLower: FULL - 3n, beyondUpper: 0n })).toBe(8n);
    expect(collectable(1000n, 2n * PER_UNIT, FULL - PER_UNIT, 0n)).toBe(3000n);
  });

  it('adds what the program already owes', () => {
    expect(collectable(1000n, 7n * PER_UNIT, 3n * PER_UNIT, 5n)).toBe(4005n);
    expect(collectable(0n, 7n * PER_UNIT, 3n * PER_UNIT, 5n)).toBe(5n);
  });
});
