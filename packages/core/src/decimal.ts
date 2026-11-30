import { InvalidAmountError } from './errors.ts';

/**
 * An exact decimal number written as a string (ADR 0003): prices and fiat values.
 * Branded: a value of this type has been validated and normalised by a constructor below
 * (no exponent, no leading zeros in the integer part, no trailing zeros in the fraction).
 */
export type DecimalString = string & { readonly __brand: 'DecimalString' };

const DECIMAL = /^(-)?(\d+)(?:\.(\d+))?$/;
const SCIENTIFIC = /^(-)?(\d+)(?:\.(\d+))?e([-+]?\d+)$/i;

function trimLeadingZeros(digits: string): string {
  let start = 0;
  while (start < digits.length - 1 && digits[start] === '0') start++;
  return digits.slice(start);
}

function trimTrailingZeros(digits: string): string {
  let end = digits.length;
  while (end > 0 && digits[end - 1] === '0') end--;
  return digits.slice(0, end);
}

function normalize(negative: boolean, integer: string, fraction: string): DecimalString {
  const whole = trimLeadingZeros(integer);
  const decimals = trimTrailingZeros(fraction);
  const body = decimals.length > 0 ? `${whole}.${decimals}` : whole;
  const isZero = body === '0';
  return (negative && !isZero ? `-${body}` : body) as DecimalString;
}

/** Validates and normalises a plain decimal string: "012.3400" -> "12.34". */
export function decimal(value: string): DecimalString {
  const match = DECIMAL.exec(value.trim());
  if (!match) throw new InvalidAmountError(`numero decimale non valido: "${value}"`);
  const [, sign, integer = '0', fraction = ''] = match;
  return normalize(sign !== undefined, integer, fraction);
}

/** Moves the decimal point of `digits` (integer + fraction) by `exponent` places. */
function shiftPoint(integer: string, fraction: string, exponent: number): [string, string] {
  const digits = integer + fraction;
  const point = integer.length + exponent;
  if (point <= 0) return ['0', '0'.repeat(-point) + digits];
  if (point >= digits.length) return [digits + '0'.repeat(point - digits.length), ''];
  return [digits.slice(0, point), digits.slice(point)];
}

/**
 * Exact decimal form of a JSON number received from a provider (e.g. a price).
 * Uses the shortest representation that round-trips, so 0.1 stays "0.1", and expands
 * exponents ("1.5e-7" -> "0.00000015"). Only for values that arrive as numbers: never do maths in floats.
 */
export function decimalFromNumber(value: number): DecimalString {
  if (!Number.isFinite(value)) throw new InvalidAmountError(`numero non finito: ${value}`);
  const text = String(value);
  const scientific = SCIENTIFIC.exec(text);
  if (!scientific) return decimal(text);
  const [, sign, integer = '0', fraction = '', exponent = '0'] = scientific;
  const [whole, decimals] = shiftPoint(integer, fraction, Number.parseInt(exponent, 10));
  return normalize(sign !== undefined, whole, decimals);
}
