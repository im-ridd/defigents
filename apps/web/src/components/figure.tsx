'use client';

import NumberFlow from '@number-flow/react';
import type { JSX } from 'react';
import { moneyFormat, type MoneyStyle } from '@/lib/format.ts';
import type { Money } from '@/lib/money.tsx';

/** The size of the one figure a page is about. */
export const BIG_FIGURE = 'text-5xl font-medium tracking-tight tabular-nums sm:text-6xl';

function signOf(amount: number, signed: boolean): string {
  if (amount < 0) return '−';
  return signed && amount > 0 ? '+' : '';
}

/**
 * An amount in the currency shown whose digits roll when it changes (still for who asked the system
 * for less motion), with the cents in the background. `still` while a finger or the mouse runs over a
 * chart: there the figure must keep up.
 */
export function Figure({
  amount,
  money,
  style = 'full',
  signed = false,
  still = false,
}: Readonly<{
  amount: number;
  money: Money;
  style?: MoneyStyle;
  /** Writes the plus too: a gain, not a value. */
  signed?: boolean;
  still?: boolean;
}>): JSX.Element {
  const { prefix, options } = moneyFormat(money.currency, amount, style);
  // Decimals step back only when they are cents: of a price below one, or of bitcoin, they are the figure.
  const cents = money.currency !== 'btc' && Math.abs(amount) >= 1;
  return (
    <NumberFlow
      className={cents ? 'figure figure-cents' : 'figure'}
      value={Math.abs(amount)}
      locales="en-US"
      format={options}
      prefix={`${signOf(amount, signed)}${prefix}`}
      animated={!still}
    />
  );
}
