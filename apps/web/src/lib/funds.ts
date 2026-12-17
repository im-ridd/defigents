import { feeCoin, type SendableAsset } from './agents-send.ts';

/**
 * Whether a managed wallet can pay for what it is asked to do (3-10g): the amount out of what it
 * holds, and the network's coin for the fee. Checked before the request leaves the page, from the
 * last scan; the API and the chain still decide.
 */

/** A decimal amount ("12.3456789") in base units, the digits past `decimals` dropped. */
export function unitsOf(amount: string, decimals: number): bigint {
  const [whole = '0', fraction = ''] = amount.trim().split('.');
  if (!/^\d+$/u.test(whole) || !/^\d*$/u.test(fraction)) return 0n;
  return BigInt(whole + fraction.slice(0, decimals).padEnd(decimals, '0'));
}

/** What a coin or token held on a network says about it. */
export interface HeldCoin {
  readonly chain: string;
  readonly asset: string;
  /** Held at the last scan, as a decimal. */
  readonly amount: string;
}

const isNative = (asset: string): boolean => asset.includes('/slip44:');

/** How much of the network's own coin is held on `chain`, as a decimal; null when none. */
export function feeCoinHeld(chain: string, holdings: readonly HeldCoin[]): string | null {
  const held = holdings.find((h) => h.chain === chain && isNative(h.asset));
  return held === undefined || unitsOf(held.amount, 30) === 0n ? null : held.amount;
}

/** One payment out of a wallet on one network. */
export interface Spend {
  /** In base units; `max` is all of it (less the fee for the network's coin). */
  readonly units: bigint | 'max';
  readonly asset: string;
  readonly symbol: string;
  readonly decimals: number;
  /** Held at the last scan, as a decimal. */
  readonly held: string;
  readonly chainName: string;
  /** The coin the network's fees are paid in, and how much of it is held (null: none). */
  readonly fee: { readonly symbol: string; readonly held: string | null };
}

/** Why the wallet cannot pay this, or null when it can. */
export function fundsProblem(spend: Spend): string | null {
  const held = unitsOf(spend.held, spend.decimals);
  if (spend.units !== 'max' && spend.units > held) {
    return `More than the wallet holds: ${spend.held} ${spend.symbol} on ${spend.chainName}`;
  }
  if (spend.fee.held === null) return `No ${spend.fee.symbol} on ${spend.chainName} to pay the network fee`;
  if (isNative(spend.asset) && spend.units !== 'max' && spend.units >= held) {
    return `Leave some ${spend.symbol} for the network fee`;
  }
  return null;
}

/** A payment of a coin the wallet can send or swap, with its network's fee coin among `holdings`. */
export function spendOf(
  asset: SendableAsset,
  units: bigint | 'max',
  holdings: readonly Pick<SendableAsset, 'chain' | 'asset' | 'amount'>[],
): Spend {
  return {
    units,
    asset: asset.asset,
    symbol: asset.symbol,
    decimals: asset.decimals,
    held: asset.amount,
    chainName: asset.chainName,
    fee: { symbol: feeCoin(asset.chain).symbol, held: feeCoinHeld(asset.chain, holdings) },
  };
}
