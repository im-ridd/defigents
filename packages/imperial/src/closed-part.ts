import {
  addDecimals,
  compareDecimals,
  decimal,
  divideDecimals,
  multiplyDecimals,
  roundDecimal,
  roundToStep,
  subtractDecimals,
  type DecimalString,
} from '@defigents/core';
import type { RawPosition } from './api.ts';
import { coinsOf } from './trades.ts';
import { fromUnits, USD_PLACES } from './units.ts';

/**
 * How much of a position an order closes, as Imperial counts it (ADR 0057): in dollars at the price the
 * position was opened at, or in shares of ten thousand. Read from real closes on 2026-12-27: dollars at
 * the entry are fixed coins, whatever the price and what other orders closed before; a share is taken
 * of what is held when the order is done, and all of it also closes what was added since.
 */

export const WHOLE_BPS = 10_000;
const ZERO = decimal('0');
const ONE = decimal('1');
const BPS = decimal(String(WHOLE_BPS));
/** What an order at market may have come out away from the coins asked: a lot, and half a percent. */
const DRIFT = decimal('0.005');
const PLACES = 12;

export interface ClosedPart {
  /** All of the position: also what is added to it before the order is done. */
  readonly whole: boolean;
  /** The share of the position as it is now, in basis points. */
  readonly bps: number;
  /** Its value at the entry price. */
  readonly sizeUsd: DecimalString;
  /** The margin behind it; none once losses ate it. */
  readonly collateralUsd: DecimalString;
}

type Held = Pick<RawPosition, 'sizeUsd' | 'entryPrice' | 'collateralUsd'>;

/** The share these coins are, rounded up: cut down to the lot, it gives them all. */
function shareOf(size: DecimalString, coins: DecimalString): number {
  const share = divideDecimals(multiplyDecimals(size, BPS), coins, PLACES) ?? BPS;
  return Math.min(WHOLE_BPS, Number(roundToStep(share, ONE, 'up')));
}

const atLeastZero = (value: DecimalString): DecimalString => (compareDecimals(value, ZERO) > 0 ? value : ZERO);

export function closedPart(held: Held, size: DecimalString, sizeDecimals: number): ClosedPart {
  const coins = coinsOf(held, sizeDecimals);
  const lot = fromUnits(1n, sizeDecimals);
  const drift = addDecimals(lot, multiplyDecimals(coins, DRIFT));
  const share = shareOf(size, coins);
  if (compareDecimals(subtractDecimals(coins, size), drift) <= 0) {
    return { whole: true, bps: WHOLE_BPS, sizeUsd: held.sizeUsd, collateralUsd: atLeastZero(held.collateralUsd) };
  }
  const margin = divideDecimals(multiplyDecimals(held.collateralUsd, decimal(String(share))), BPS, PLACES) ?? ZERO;
  // Imperial takes dollars to the nearest basis point, then to the lot: a quarter of one more gives our coins.
  const near = addDecimals(size, fromUnits(25n, sizeDecimals + 2));
  return {
    whole: false,
    bps: share,
    sizeUsd: roundDecimal(multiplyDecimals(near, held.entryPrice), USD_PLACES),
    collateralUsd: atLeastZero(margin),
  };
}

/** A position with an order that adds to it done at a price: exits sent with that order close its coins alone. */
export function withAdded(
  held: Held,
  added: { readonly size: DecimalString; readonly price: DecimalString },
  sizeDecimals: number,
): Held {
  const coins = addDecimals(coinsOf(held, sizeDecimals), added.size);
  const sizeUsd = addDecimals(held.sizeUsd, multiplyDecimals(added.size, added.price));
  return { sizeUsd, entryPrice: divideDecimals(sizeUsd, coins, PLACES) ?? added.price, collateralUsd: ZERO };
}
