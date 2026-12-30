'use client';

import type { MeasuresView } from '@defigents/api-contract';
import type { Money } from '@/lib/money.tsx';
import type { MoneyStyle } from '@/lib/format.ts';

/**
 * A profit-and-loss figure in the currency shown (Fase 4b). The API gives each figure in dollars,
 * euros and bitcoin at the rates of each movement's moment; where a unit has no rate (no past euro
 * price yet), the dollars at today's rate stand in. Display only.
 */
export function inCurrency(m: MeasuresView, money: Money): number | null {
  if (money.currency === 'usd') return m.usd === null ? null : Number(m.usd);
  const own = m[money.currency];
  if (own !== null) return Number(own);
  return m.usd === null ? null : money.convert(m.usd);
}

/** Signed and formatted: "+€12.40", "−₿0.0012", "—" without a figure. */
export function signed(value: number | null, money: Money, style: MoneyStyle = 'full'): string {
  if (value === null) return '—';
  let sign = '';
  if (value > 0) sign = '+';
  else if (value < 0) sign = '−';
  return `${sign}${money.formatAmount(Math.abs(value), style)}`;
}

/** Percent of `base` (the cost), null without one. */
export function percentOf(value: number | null, base: number | null): number | null {
  if (value === null || base === null || base === 0) return null;
  return (value / base) * 100;
}

/** Green ahead, red behind, gray at zero (the sign is always written too). */
export function tone(value: number | null): string {
  if (value === null || Math.abs(value) < 1e-12) return 'text-sub';
  return value > 0 ? 'text-gain' : 'text-loss';
}

/** One formatter per number of decimals: building an `Intl.NumberFormat` is slow, long lists call this a lot. */
const percentFormats = new Map<number, Intl.NumberFormat>();

export function percentFormat(places: number): Intl.NumberFormat {
  let format = percentFormats.get(places);
  if (!format) {
    format = new Intl.NumberFormat('en-US', { maximumFractionDigits: places });
    percentFormats.set(places, format);
  }
  return format;
}

/** A percentage with its sign ("+12.5%", "−3.1%"), empty without one. */
export function signedPercent(value: number | null, places = 2): string {
  if (value === null) return '';
  // As shown: a change that rounds to zero has no sign.
  const factor = 10 ** places;
  const rounded = Math.round(value * factor) / factor;
  let sign = '';
  if (rounded > 0) sign = '+';
  else if (rounded < 0) sign = '−';
  return `${sign}${percentFormat(places).format(Math.abs(rounded))}%`;
}

/** Where zero is and how long a unit is, in percent of the room for a bar. */
export interface PnlScale {
  readonly zero: number;
  readonly perUnit: number;
}

/** One scale for bars either side of zero: in the middle with gains and losses, else at the edge. */
export function pnlScale(values: readonly number[]): PnlScale {
  const largest = Math.max(...values.map(Math.abs), 1e-12);
  const hasLoss = values.some((v) => v < 0);
  const hasGain = values.some((v) => v > 0);
  if (hasLoss && hasGain) return { zero: 50, perUnit: 50 / largest };
  return { zero: hasLoss ? 100 : 0, perUnit: 100 / largest };
}
