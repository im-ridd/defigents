import {
  compareDecimals,
  decimal,
  divideDecimals,
  formatUnits,
  multiplyDecimals,
  roundToStep,
  type DecimalString,
  type StepRounding,
} from '@defigents/core';
import { z } from 'zod';

/**
 * Arch counts in whole numbers: sizes in lots, so many to a coin, and prices in millionths of a dollar
 * for one lot. Orders outside this package are in coins, and in dollars for a coin.
 */

const USD_DECIMALS = 6;
const USD_UNITS = decimal('1000000');
const ONE = decimal('1');
const ZERO = decimal('0');
/** A coin is a power of ten of lots, a million at most: sizes always come out exact. */
const SIZE_PLACES = 12;

/** A whole number of the exchange, exact whatever its size. */
export const whole = z.union([z.number().int(), z.bigint()]).transform(BigInt);

export const usd = (raw: bigint): DecimalString => decimal(formatUnits({ raw, decimals: USD_DECIMALS }));

/** Dollars in millionths, whole. */
export function usdUnits(value: DecimalString, rounding: StepRounding): bigint {
  return BigInt(roundToStep(multiplyDecimals(value, USD_UNITS), ONE, rounding));
}

/** Lots as coins; undefined for a market whose lots are unknown. */
export function coinsOf(lots: bigint, lotsPerCoin: bigint): DecimalString {
  const coins = divideDecimals(decimal(String(lots)), decimal(String(lotsPerCoin)), SIZE_PLACES);
  if (coins === undefined) throw new RangeError('a market whose coins have no lots');
  return coins;
}

/** The price of a lot as the price of a coin. */
export const coinPrice = (perLot: bigint, lotsPerCoin: bigint): DecimalString =>
  multiplyDecimals(usd(perLot), decimal(String(lotsPerCoin)));

function wholeNumber(value: DecimalString | undefined): number | undefined {
  if (value === undefined || value.includes('.') || compareDecimals(value, ZERO) <= 0) return undefined;
  const number = Number(value);
  return Number.isSafeInteger(number) ? number : undefined;
}

/** Coins as lots; undefined when they are not whole lots. */
export const lotsOf = (coins: DecimalString, lotsPerCoin: bigint): number | undefined =>
  wholeNumber(multiplyDecimals(coins, decimal(String(lotsPerCoin))));

/** The price of a coin as the price of a lot; undefined when Arch cannot write it. */
export const lotPrice = (price: DecimalString, lotsPerCoin: bigint): number | undefined =>
  wholeNumber(divideDecimals(multiplyDecimals(price, USD_UNITS), decimal(String(lotsPerCoin)), SIZE_PLACES));
