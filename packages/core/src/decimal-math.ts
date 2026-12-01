import type { Amount } from './amount.ts';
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

export function sumDecimals(values: Iterable<DecimalString>): DecimalString {
  let total = decimal('0');
  for (const value of values) total = addDecimals(total, value);
  return total;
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
