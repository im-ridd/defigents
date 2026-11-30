import type { AssetId, ChainId } from '@defigents/core';
import { HIVE, STEEM } from '@defigents/graphene';
import { BITCOIN_MAINNET, BTC } from '@defigents/bitcoin';
import { SOL, SOLANA_MAINNET } from '@defigents/solana';
import { TRON_MAINNET, TRX } from '@defigents/tron';

/**
 * Identifiers of non-EVM assets at the price providers (ADR 0003: each adapter translates).
 * EVM chains are mapped by their EIP-155 id instead.
 */

/** Assets known to CoinGecko (and to DefiLlama as `coingecko:<id>`) by coin id. */
export const COINGECKO_COIN_IDS: Readonly<Partial<Record<AssetId, string>>> = {
  [SOL]: 'solana',
  [BTC]: 'bitcoin',
  [TRX]: 'tron',
  [STEEM.native]: 'steem',
  [STEEM.dollar]: 'steem-dollars',
  [HIVE.native]: 'hive',
  [HIVE.dollar]: 'hive_dollar',
};

/** Token platforms of non-EVM chains: CAIP-19 token namespace, DefiLlama chain slug, CoinGecko platform id. */
export const TOKEN_PLATFORMS: Readonly<
  Partial<Record<ChainId, { namespace: string; llama: string; coingecko: string }>>
> = {
  [SOLANA_MAINNET]: { namespace: 'token', llama: 'solana', coingecko: 'solana' },
  [TRON_MAINNET]: { namespace: 'trc20', llama: 'tron', coingecko: 'tron' },
};

/** Chains whose assets these tables can price. */
export const NON_EVM_CHAINS: ReadonlySet<ChainId> = new Set([
  SOLANA_MAINNET,
  STEEM.chainId,
  HIVE.chainId,
  BITCOIN_MAINNET,
  TRON_MAINNET,
]);
