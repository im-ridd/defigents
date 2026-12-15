/**
 * Exact decimals for what the signer counts on venues (ADR 0003: never floats). A value is a bigint
 * of units of 10^-18: venues write prices and sizes with far fewer places, and anything finer is
 * refused rather than rounded. The signer has its own copy instead of importing `core` (ADR 0041).
 */

export const SCALE = 18;
const ONE = 10n ** BigInt(SCALE);
const DECIMAL = /^(\d{1,20})(?:\.(\d{1,18}))?$/u;

/** Units of 10^-18 of a plain decimal string (`123.45`); undefined when it is not one. */
export function parseUnits(text: string): bigint | undefined {
  const match = DECIMAL.exec(text);
  if (!match) return undefined;
  const [, whole = '0', fraction = ''] = match;
  return BigInt(whole) * ONE + BigInt(fraction.padEnd(SCALE, '0'));
}

/** Units as a decimal string without trailing zeros (`100.5`, `7`). */
export function formatUnits(units: bigint): string {
  const negative = units < 0n;
  const absolute = negative ? -units : units;
  const whole = absolute / ONE;
  let fraction = (absolute % ONE).toString().padStart(SCALE, '0');
  let end = fraction.length;
  while (end > 0 && fraction.charAt(end - 1) === '0') end--;
  fraction = fraction.slice(0, end);
  const text = fraction === '' ? whole.toString() : `${whole.toString()}.${fraction}`;
  return negative ? `-${text}` : text;
}

/** price × size, rounded up: the signer never counts less than an order is worth. */
export function notionalUnits(price: bigint, size: bigint): bigint {
  const product = price * size;
  const quotient = product / ONE;
  return product % ONE === 0n ? quotient : quotient + 1n;
}

/**
 * A decimal as venues write it on the wire: no leading or trailing zeros (`0100.50` → `100.5`), the
 * form Hyperliquid's own SDK signs. Undefined when the text is not a plain decimal.
 */
export function wireDecimal(text: string): string | undefined {
  const units = parseUnits(text);
  return units === undefined ? undefined : formatUnits(units);
}
