import { amount } from '../amount.ts';
import { compareDecimals, valueOf } from '../decimal-math.ts';
import type { DecimalString } from '../decimal.ts';

/**
 * What a swap is worth in USD, as the platform's caps count it (ADR 0042): the larger of what it
 * sells and the least it buys, so that a worthless token on one side cannot hide a valuable one on
 * the other. The signer counts the same way on its own.
 */

export interface PricedSwapSide {
  /** CAIP-19. */
  readonly asset: string;
  /** Base units. */
  readonly amount: bigint;
  /** From the asset table; undefined when unknown (the chain's coin is known anyway). */
  readonly decimals: number | undefined;
  /** USD per whole unit; undefined without a usable price. */
  readonly usd: DecimalString | undefined;
}

/** Every EVM chain's own coin has 18 decimals, whatever its SLIP-44 number (ETH 60, BNB 714, POL 966…). */
const EVM_COIN = /^eip155:\d+\/slip44:\d+$/u;
const SOL_COIN = /^solana:[1-9A-HJ-NP-Za-km-z]{32}\/slip44:501$/u;

/** Decimals of a chain's own coin (the coins of EVM chains: 18; SOL: 9). */
export function coinDecimals(asset: string): number | undefined {
  if (EVM_COIN.test(asset)) return 18;
  if (SOL_COIN.test(asset)) return 9;
  return undefined;
}

function sideValue(side: PricedSwapSide): DecimalString | undefined {
  const decimals = side.decimals ?? coinDecimals(side.asset);
  if (decimals === undefined || side.usd === undefined || side.amount <= 0n) return undefined;
  return valueOf(amount(side.amount, decimals), side.usd);
}

/** Undefined when neither side can be valued. */
export function swapValueUsd(sold: PricedSwapSide, leastBought: PricedSwapSide): DecimalString | undefined {
  const a = sideValue(sold);
  const b = sideValue(leastBought);
  if (a === undefined || b === undefined) return a ?? b;
  return compareDecimals(a, b) >= 0 ? a : b;
}
