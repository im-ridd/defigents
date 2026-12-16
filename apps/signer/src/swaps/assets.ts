import { NATIVE_TOKEN } from './evm-routers.ts';
import { WRAPPED_SOL } from './jupiter.ts';

/**
 * Asset ids (CAIP-19) as the app writes them, for the chains the signer swaps on: the mandate names
 * assets this way and the price table is keyed by them. The signer's own copy of the catalog's few
 * facts it needs (ADR 0041: it imports no workspace package).
 */

export const SOLANA_CHAIN = 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp';
export const SOL_ASSET = `${SOLANA_CHAIN}/slip44:501`;
/** SLIP-44 coin type of each EVM chain's own coin, as in the catalog of `packages/evm`. */
const NATIVE_COIN: ReadonlyMap<bigint, number> = new Map([
  [1n, 60],
  [10n, 60],
  [56n, 714],
  [100n, 700],
  [130n, 60],
  [137n, 966],
  [146n, 10_007],
  [999n, 2457],
  [8453n, 60],
  [42_161n, 60],
  [43_114n, 9000],
  [59_144n, 60],
  [80_094n, 8008],
]);
/** Every EVM coin above has 18 decimals, SOL has 9: used when the asset table has none. */
const EVM_COIN_DECIMALS = 18;
const SOL_DECIMALS = 9;

const EVM_CHAIN = /^eip155:([1-9]\d{0,15})$/u;

/** The EVM chain id of `eip155:<id>`; undefined for anything else. */
export function evmChainOf(chain: string): bigint | undefined {
  const match = EVM_CHAIN.exec(chain);
  return match?.[1] === undefined ? undefined : BigInt(match[1]);
}

/** The asset id of a token (lowercase) or of the coin (`NATIVE_TOKEN`) on an EVM chain; undefined if unknown. */
export function evmAssetOf(chainId: bigint, token: string): string | undefined {
  const chain = `eip155:${chainId.toString()}`;
  if (token !== NATIVE_TOKEN) return `${chain}/erc20:${token}`;
  const coin = NATIVE_COIN.get(chainId);
  return coin === undefined ? undefined : `${chain}/slip44:${String(coin)}`;
}

/** The mint a Solana asset id is swapped through: SOL through wrapped SOL. Undefined for anything else. */
export function solanaMintOf(asset: string): string | undefined {
  if (asset === SOL_ASSET) return WRAPPED_SOL;
  const prefix = `${SOLANA_CHAIN}/token:`;
  return asset.startsWith(prefix) ? asset.slice(prefix.length) : undefined;
}

/** Decimals of a chain's own coin; undefined for a token (the asset table knows them). */
export function coinDecimals(asset: string): number | undefined {
  if (asset === SOL_ASSET) return SOL_DECIMALS;
  return /^eip155:\d+\/slip44:\d+$/u.test(asset) ? EVM_COIN_DECIMALS : undefined;
}
