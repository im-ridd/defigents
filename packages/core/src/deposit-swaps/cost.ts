import type { Amount } from '../amount.ts';
import { decimal, type DecimalString } from '../decimal.ts';
import { compareDecimals, divideDecimals, multiplyDecimals, subtractDecimals, valueOf } from '../decimal-math.ts';

/** One side of a swap with its market price (both sides in the same currency). */
export interface PricedAmount {
  readonly amount: Amount;
  readonly price: DecimalString;
}

const HUNDRED = decimal('100');
const COST_DECIMALS = 4;

/**
 * What a swap costs in all, as a percentage of what is sent, against the market prices of the same
 * moment: "0.3300" means 0.33 of every 100 are lost to fees and spread. Negative when the service gives
 * more than the market. Undefined when what is sent has no value to compare with.
 */
export function swapCostPercent(sent: PricedAmount, received: PricedAmount): DecimalString | undefined {
  const sentValue = valueOf(sent.amount, sent.price);
  if (compareDecimals(sentValue, decimal('0')) <= 0) return undefined;
  const lost = subtractDecimals(sentValue, valueOf(received.amount, received.price));
  return divideDecimals(multiplyDecimals(lost, HUNDRED), sentValue, COST_DECIMALS);
}
