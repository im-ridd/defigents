import { valueOf, multiplyDecimals, roundToStep } from '../decimal-math.ts';
import { decimal, type DecimalString } from '../decimal.ts';
import type { Amount } from '../amount.ts';
import { keptFeeBps } from './comparison.ts';

/**
 * Who brings people to Swap gets a part of our fee (docs/piani/fase-swap-3.md, S-3e): never more than the fee, and never
 * on top of the price.
 */

const ONE_BPS = decimal('0.0001');
/** Dollars are written down to the millionth, always rounded down. */
const USD_STEP = decimal('0.000001');

export interface SwapFeeTaken {
  readonly provider: string;
  /** Our fee inside the swap, as it was asked. */
  readonly appFeeBps: number;
  /** What was sent. */
  readonly sent: Amount;
}

/** The dollars that stay with us of a swap, at the price of the coin sent; a service may keep a part of our fee. */
export function swapKeptUsd({ provider, appFeeBps, sent }: SwapFeeTaken, priceUsd: DecimalString): DecimalString {
  const share = multiplyDecimals(decimal(String(keptFeeBps(provider, appFeeBps))), ONE_BPS);
  return roundToStep(multiplyDecimals(valueOf(sent, priceUsd), share), USD_STEP, 'down');
}

/** For how long whoever came counts, from their first delivered swap: `app.swap_referrals_due` holds to it. */
export const SWAP_REFERRAL_MONTHS = 12;
