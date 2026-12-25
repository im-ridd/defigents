/** Decimals as they are typed and as the API sends them, worked on as integers so nothing is lost. */

const DIGITS = /^\d+$/u;

export function decimalsOf(value: string): number {
  return value.split('.')[1]?.length ?? 0;
}

/** A decimal as an integer of `decimals` places, extra digits cut; null when it is not a plain positive number. */
export function scaled(value: string, decimals: number): bigint | null {
  const [whole = '', fraction = '', ...rest] = value.trim().split('.');
  if (rest.length > 0 || !DIGITS.test(whole) || (fraction !== '' && !DIGITS.test(fraction))) return null;
  return BigInt(whole + fraction.slice(0, decimals).padEnd(decimals, '0'));
}

/** The integer of `decimals` places as a decimal, without trailing zeros. */
export function unscaled(value: bigint, decimals: number): string {
  if (decimals === 0) return value.toString();
  const digits = value.toString().padStart(decimals + 1, '0');
  let fraction = digits.slice(-decimals);
  while (fraction.endsWith('0')) fraction = fraction.slice(0, -1);
  const whole = digits.slice(0, -decimals);
  return fraction.length > 0 ? `${whole}.${fraction}` : whole;
}

export function isPositive(value: number): boolean {
  return Number.isFinite(value) && value > 0;
}
