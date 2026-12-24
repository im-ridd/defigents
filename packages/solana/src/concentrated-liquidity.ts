/**
 * The arithmetic of concentrated liquidity, as Orca's Whirlpools do it (Uniswap v3's formulas with
 * 64 fractional bits): what a position holds at the pool's price, and the fees it has not collected
 * yet. Everything is rounded down, as the program pays it out. Pure: no I/O.
 */

/** Prices are square roots with 64 fractional bits; so are the fees earned per unit of liquidity. */
const PRICE_BITS = 64n;
/** Inner precision of the powers. */
const POWER_BITS = 128n;
const ONE = 1n << POWER_BITS;
/** The square root of 1.0001, the price step between two ticks, with 128 fractional bits. */
const TICK_STEP = 340299380613952818054172298683778356828n;

/** Counters of fees are 128 bits wide and start again from zero when they are full. */
const wrapped = (value: bigint): bigint => BigInt.asUintN(128, value);

/** The square root of the price at a tick. */
export function sqrtPriceAtTick(tick: number): bigint {
  let power = ONE;
  let factor = TICK_STEP;
  for (let left = Math.abs(tick); left > 0; left = Math.floor(left / 2)) {
    if (left % 2 === 1) power = (power * factor) >> POWER_BITS;
    factor = (factor * factor) >> POWER_BITS;
  }
  const price = tick < 0 ? (ONE * ONE) / power : power;
  return price >> (POWER_BITS - PRICE_BITS);
}

/** The price range of a position, in ticks: the lower one is inside, the upper one outside. */
export interface TickRange {
  readonly lower: number;
  readonly upper: number;
}

export const isInRange = (tick: number, range: TickRange): boolean => tick >= range.lower && tick < range.upper;

/** What `liquidity` in a range is made of at a price: only token A below the range, only B above it. */
export function amountsAt(liquidity: bigint, sqrtPrice: bigint, range: TickRange): { a: bigint; b: bigint } {
  const low = sqrtPriceAtTick(range.lower);
  const high = sqrtPriceAtTick(range.upper);
  const inside = [low, sqrtPrice, high].toSorted((x, y) => (x < y ? -1 : 1))[1] ?? sqrtPrice;
  return {
    a: ((liquidity << PRICE_BITS) * (high - inside)) / (high * inside),
    b: (liquidity * (inside - low)) >> PRICE_BITS,
  };
}

/** A counter of what a unit of liquidity has earned: in the whole pool, and beyond each end of the range. */
export interface Growth {
  readonly global: bigint;
  readonly beyondLower: bigint;
  readonly beyondUpper: bigint;
}

/** What a unit of liquidity has earned while the price was inside the range. */
export function growthInside(tick: number, range: TickRange, growth: Growth): bigint {
  const below = tick >= range.lower ? growth.beyondLower : growth.global - growth.beyondLower;
  const above = tick < range.upper ? growth.beyondUpper : growth.global - growth.beyondUpper;
  return wrapped(growth.global - below - above);
}

/** What a position can collect: what the program already owes it, plus what it earned since then. */
export function collectable(liquidity: bigint, inside: bigint, since: bigint, owed: bigint): bigint {
  return owed + ((liquidity * wrapped(inside - since)) >> PRICE_BITS);
}
