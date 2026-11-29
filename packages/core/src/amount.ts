import { InvalidAmountError } from './errors.ts';

/**
 * An exact quantity of an asset (ADR 0003): integer base units plus the asset's decimals.
 * Never convert to `number` for calculations; `formatUnits` is for display and export.
 */
export interface Amount {
  readonly raw: bigint;
  readonly decimals: number;
}

const MAX_DECIMALS = 255;
const DECIMAL_STRING = /^(-)?(\d+)(?:\.(\d+))?$/;

function ensureDecimals(decimals: number): void {
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > MAX_DECIMALS) {
    throw new InvalidAmountError(`decimali non validi: ${decimals}`);
  }
}

export function amount(raw: bigint, decimals: number): Amount {
  ensureDecimals(decimals);
  return { raw, decimals };
}

/** "12.345" with 6 decimals -> raw 12345000n. Rejects more fractional digits than the asset supports. */
export function parseUnits(value: string, decimals: number): Amount {
  ensureDecimals(decimals);
  const match = DECIMAL_STRING.exec(value.trim());
  if (!match) throw new InvalidAmountError(`importo non valido: "${value}"`);
  const [, sign, whole = '0', fraction = ''] = match;
  if (fraction.length > decimals) {
    throw new InvalidAmountError(`"${value}" ha più di ${decimals} decimali`);
  }
  const magnitude = BigInt(whole + fraction.padEnd(decimals, '0'));
  return { raw: sign ? -magnitude : magnitude, decimals };
}

function trimTrailingZeros(digits: string): string {
  let end = digits.length;
  while (end > 0 && digits[end - 1] === '0') end--;
  return digits.slice(0, end);
}

/** Exact decimal string without trailing zeros: raw 12345000n with 6 decimals -> "12.345". */
export function formatUnits(value: Amount): string {
  ensureDecimals(value.decimals);
  const negative = value.raw < 0n;
  const magnitude = negative ? -value.raw : value.raw;
  const base = 10n ** BigInt(value.decimals);
  const whole = (magnitude / base).toString();
  const fraction =
    value.decimals > 0 ? trimTrailingZeros((magnitude % base).toString().padStart(value.decimals, '0')) : '';
  const sign = negative && magnitude !== 0n ? '-' : '';
  return fraction.length > 0 ? `${sign}${whole}.${fraction}` : `${sign}${whole}`;
}

function ensureSameDecimals(a: Amount, b: Amount): void {
  if (a.decimals !== b.decimals) {
    throw new InvalidAmountError(`decimali diversi (${a.decimals} e ${b.decimals}): stesso asset?`);
  }
}

export function addAmounts(a: Amount, b: Amount): Amount {
  ensureSameDecimals(a, b);
  return { raw: a.raw + b.raw, decimals: a.decimals };
}

export function subtractAmounts(a: Amount, b: Amount): Amount {
  ensureSameDecimals(a, b);
  return { raw: a.raw - b.raw, decimals: a.decimals };
}

export function isZero(value: Amount): boolean {
  return value.raw === 0n;
}
