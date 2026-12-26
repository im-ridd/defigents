import {
  decimal,
  formatUnits,
  multiplyDecimals,
  roundToStep,
  type DecimalString,
  type StepRounding,
} from '@defigents/core';

/** Amounts as Imperial writes them: whole numbers of 10^-6 dollars, trigger prices of 10^-9. */

export const USD_PLACES = 6;
export const PRICE_PLACES = 9;

const ONE = decimal('1');
const scale = (places: number): DecimalString => decimal(`1${'0'.repeat(places)}`);

/** `12.3456789` with 6 places, rounded up: 12345679n. */
export function toUnits(value: DecimalString, places: number, rounding: StepRounding): bigint {
  return BigInt(roundToStep(multiplyDecimals(value, scale(places)), ONE, rounding));
}

export const fromUnits = (raw: string | bigint, places: number): DecimalString =>
  decimal(formatUnits({ raw: BigInt(raw), decimals: places }));
