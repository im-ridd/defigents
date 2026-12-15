import type { Amount } from './amount.ts';
import { InvalidAmountError } from './errors.ts';
import { decimal, type DecimalString } from './decimal.ts';

/**
 * Exact arithmetic on DecimalString values (ADR 0003): a value is a bigint plus a scale, so
 * prices × amounts and sums never go through floating point. Rounding happens only for display.
 */
interface Scaled {
  readonly units: bigint;
  readonly scale: number;
}

function toScaled(value: DecimalString): Scaled {
  const negative = value.startsWith('-');
  const [whole = '0', fraction = ''] = (negative ? value.slice(1) : value).split('.');
  const units = BigInt(whole + fraction);
  return { units: negative ? -units : units, scale: fraction.length };
}

function fromScaled({ units, scale }: Scaled): DecimalString {
  const negative = units < 0n;
  const digits = (negative ? -units : units).toString().padStart(scale + 1, '0');
  const whole = digits.slice(0, digits.length - scale);
  const fraction = digits.slice(digits.length - scale);
  const sign = negative ? '-' : '';
  return decimal(scale > 0 ? sign + whole + '.' + fraction : sign + whole);
}

function align(a: Scaled, b: Scaled): [bigint, bigint, number] {
  const scale = Math.max(a.scale, b.scale);
  return [a.units * 10n ** BigInt(scale - a.scale), b.units * 10n ** BigInt(scale - b.scale), scale];
}

/** Value of a quantity at a unit price: exact, e.g. 1.5 ETH × 3000.25 USD = 4500.375 USD. */
export function valueOf(quantity: Amount, price: DecimalString): DecimalString {
  const p = toScaled(price);
  return fromScaled({ units: quantity.raw * p.units, scale: quantity.decimals + p.scale });
}

export function addDecimals(a: DecimalString, b: DecimalString): DecimalString {
  const [x, y, scale] = align(toScaled(a), toScaled(b));
  return fromScaled({ units: x + y, scale });
}

/** `a × b`, exactly (the scales add up). */
export function multiplyDecimals(a: DecimalString, b: DecimalString): DecimalString {
  const x = toScaled(a);
  const y = toScaled(b);
  return fromScaled({ units: x.units * y.units, scale: x.scale + y.scale });
}

/** A decimal parsed once, for many exact products (`ExactSum.addValue`). */
export interface ParsedDecimal {
  readonly units: bigint;
  readonly scale: number;
}

export function parseDecimal(value: DecimalString): ParsedDecimal {
  return toScaled(value);
}

/**
 * Exact running total without a string per step: for sums of thousands of values (a chart's
 * every bucket), where `addDecimals` would parse and print each partial total.
 */
export class ExactSum {
  #units = 0n;
  #scale = 0;

  add(value: ParsedDecimal): void {
    if (value.scale > this.#scale) {
      this.#units *= 10n ** BigInt(value.scale - this.#scale);
      this.#scale = value.scale;
    }
    this.#units += value.units * 10n ** BigInt(this.#scale - value.scale);
  }

  /** Adds `quantity × price`, exactly. */
  addValue(quantity: Amount, price: ParsedDecimal): void {
    this.add({ units: quantity.raw * price.units, scale: quantity.decimals + price.scale });
  }

  total(): DecimalString {
    return fromScaled({ units: this.#units, scale: this.#scale });
  }
}

export function sumDecimals(values: Iterable<DecimalString>): DecimalString {
  const sum = new ExactSum();
  for (const value of values) sum.add(toScaled(value));
  return sum.total();
}

/** Negative, zero or positive, like a sort comparator. */
export function compareDecimals(a: DecimalString, b: DecimalString): number {
  const [x, y] = align(toScaled(a), toScaled(b));
  if (x === y) return 0;
  return x < y ? -1 : 1;
}

/** Rounds half away from zero to `places` decimals (for fiat totals, e.g. cents). */
export function roundDecimal(value: DecimalString, places: number): DecimalString {
  const v = toScaled(value);
  if (v.scale <= places) return value;
  const factor = 10n ** BigInt(v.scale - places);
  const half = factor / 2n;
  const magnitude = v.units < 0n ? -v.units : v.units;
  const rounded = (magnitude + half) / factor;
  return fromScaled({ units: v.units < 0n ? -rounded : rounded, scale: places });
}

/** `a / b` with `places` decimals, rounded down in magnitude; undefined when `b` is zero. */
export function divideDecimals(a: DecimalString, b: DecimalString, places: number): DecimalString | undefined {
  const x = toScaled(a);
  const y = toScaled(b);
  if (y.units === 0n) return undefined;
  // a / b = (x.units / 10^x.scale) / (y.units / 10^y.scale); scaled by 10^places.
  const units = (x.units * 10n ** BigInt(places + y.scale)) / (y.units * 10n ** BigInt(x.scale));
  return fromScaled({ units, scale: places });
}

export function subtractDecimals(a: DecimalString, b: DecimalString): DecimalString {
  const [x, y, scale] = align(toScaled(a), toScaled(b));
  return fromScaled({ units: x - y, scale });
}

export function negateDecimal(value: DecimalString): DecimalString {
  const v = toScaled(value);
  return fromScaled({ units: -v.units, scale: v.scale });
}

/** `down` toward minus infinity, `up` toward plus infinity: a buy limit rounds down, a sell limit up. */
export type StepRounding = 'down' | 'up';

function divideRounded(numerator: bigint, denominator: bigint, rounding: StepRounding): bigint {
  const quotient = numerator / denominator;
  const exact = quotient * denominator === numerator;
  if (exact) return quotient;
  // Bigint division truncates toward zero: one step more on the side asked.
  if (rounding === 'down') return numerator < 0n ? quotient - 1n : quotient;
  return numerator > 0n ? quotient + 1n : quotient;
}

/** The multiple of `step` nearest to `value` on the side asked (sizes to a lot, prices to a tick). */
export function roundToStep(value: DecimalString, step: DecimalString, rounding: StepRounding): DecimalString {
  const [x, s, scale] = align(toScaled(value), toScaled(step));
  if (s <= 0n) throw new InvalidAmountError(`step must be positive: ${step}`);
  return fromScaled({ units: divideRounded(x, s, rounding) * s, scale });
}

export function isMultipleOf(value: DecimalString, step: DecimalString): boolean {
  const [x, s] = align(toScaled(value), toScaled(step));
  return s > 0n && x % s === 0n;
}

/**
 * Rounds to at most `figures` significant digits and `maxDecimals` decimals, on the side asked.
 * Whole numbers are never cut (Hyperliquid's rule for prices: 123456 is valid with 5 figures).
 */
export function roundToSignificant(
  value: DecimalString,
  figures: number,
  maxDecimals: number,
  rounding: StepRounding,
): DecimalString {
  const v = toScaled(value);
  if (v.units === 0n) return value;
  const digits = (v.units < 0n ? -v.units : v.units).toString().length;
  // value is in [10^magnitude, 10^(magnitude + 1)).
  const magnitude = digits - v.scale - 1;
  const decimals = Math.min(maxDecimals, Math.max(0, figures - 1 - magnitude));
  return roundToStep(value, fromScaled({ units: 1n, scale: decimals }), rounding);
}

/** Decimal places of a normalised value: "0.001" → 3. */
export function decimalPlaces(value: DecimalString): number {
  return toScaled(value).scale;
}

/** Significant digits of a normalised value: "0.00120" → 2, "1200" → 4 (whole numbers count every digit). */
export function significantDigits(value: DecimalString): number {
  const v = toScaled(value);
  const magnitude = v.units < 0n ? -v.units : v.units;
  return magnitude === 0n ? 0 : magnitude.toString().length;
}
