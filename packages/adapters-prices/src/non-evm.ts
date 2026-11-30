import type { AssetId, ChainId } from '@defigents/core';
import { HIVE, STEEM } from '@defigents/graphene';
import { SOL, SOLANA_MAINNET } from '@defigents/solana';

/**
 * Identifiers of non-EVM assets at the price providers (ADR 0003: each adapter translates).
 * EVM chains are mapped by their EIP-155 id instead.
 */

/** Assets known to CoinGecko (and to DefiLlama as `coingecko:<id>`) by coin id. */
export const COINGECKO_COIN_IDS: Readonly<Partial<Record<AssetId, string>>> = {
  [SOL]: 'solana',
  [STEEM.native]: 'steem',
  [STEEM.dollar]: 'steem-dollars',
  [HIVE.native]: 'hive',
  [HIVE.dollar]: 'hive_dollar',
};

/** Token platforms of non-EVM chains: DefiLlama chain slug and CoinGecko platform id. */
export const TOKEN_PLATFORMS: Readonly<Partial<Record<ChainId, { llama: string; coingecko: string }>>> = {
  [SOLANA_MAINNET]: { llama: 'solana', coingecko: 'solana' },
};

/** Chains whose assets these tables can price. */
export const NON_EVM_CHAINS: ReadonlySet<ChainId> = new Set([SOLANA_MAINNET, STEEM.chainId, HIVE.chainId]);
