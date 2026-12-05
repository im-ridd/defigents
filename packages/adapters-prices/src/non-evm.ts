import { MONERO_MAINNET, tonFriendlyAddress, XMR, type AssetId, type ChainId } from '@defigents/core';
import { COSMOS_HUB, CRONOS_POS, THORCHAIN } from '@defigents/cosmos';
import { HIVE, STEEM } from '@defigents/graphene';
import { KAS, KASPA_MAINNET } from '@defigents/kaspa';
import { BITCOIN_MAINNET, BTC, DOGE, DOGECOIN_MAINNET, LITECOIN_MAINNET, LTC } from '@defigents/bitcoin';
import { SOL, SOLANA_MAINNET } from '@defigents/solana';
import { TON, TON_MAINNET, tonRawAddress } from '@defigents/ton';
import { TRON_MAINNET, TRX } from '@defigents/tron';

/**
 * Identifiers of non-EVM assets at the price providers (ADR 0003: each adapter translates).
 * EVM chains are mapped by their EIP-155 id instead.
 */

/** Assets known to CoinGecko (and to DefiLlama as `coingecko:<id>`) by coin id. */
export const COINGECKO_COIN_IDS: Readonly<Partial<Record<AssetId, string>>> = {
  [SOL]: 'solana',
  [BTC]: 'bitcoin',
  [DOGE]: 'dogecoin',
  [LTC]: 'litecoin',
  [COSMOS_HUB.native]: 'cosmos',
  [THORCHAIN.native]: 'thorchain',
  [CRONOS_POS.native]: 'crypto-com-chain',
  [KAS]: 'kaspa',
  [TRX]: 'tron',
  [TON]: 'the-open-network',
  [STEEM.native]: 'steem',
  [STEEM.dollar]: 'steem-dollars',
  [HIVE.native]: 'hive',
  [HIVE.dollar]: 'hive_dollar',
  // Entered by hand (ADR 0022): no network we read holds it.
  [XMR]: 'monero',
};

export interface TokenPlatform {
  /** CAIP-19 asset namespace of the chain's tokens. */
  readonly namespace: string;
  readonly llama: string;
  readonly coingecko: string;
  /** Token address as each provider wants it (default: the CAIP-19 reference as is). */
  readonly llamaAddress?: (reference: string) => string;
  readonly coingeckoAddress?: (reference: string) => string;
}

/** Token platforms of non-EVM chains. TON: DefiLlama takes the raw form, CoinGecko only `EQ…` (checked live). */
export const TOKEN_PLATFORMS: Readonly<Partial<Record<ChainId, TokenPlatform>>> = {
  [SOLANA_MAINNET]: { namespace: 'token', llama: 'solana', coingecko: 'solana' },
  [TRON_MAINNET]: { namespace: 'trc20', llama: 'tron', coingecko: 'tron' },
  [TON_MAINNET]: {
    namespace: 'jetton',
    llama: 'ton',
    coingecko: 'the-open-network',
    llamaAddress: tonRawAddress,
    coingeckoAddress: (reference) => tonFriendlyAddress(reference),
  },
};

/** Chains whose assets these tables can price. */
export const NON_EVM_CHAINS: ReadonlySet<ChainId> = new Set([
  SOLANA_MAINNET,
  STEEM.chainId,
  HIVE.chainId,
  BITCOIN_MAINNET,
  DOGECOIN_MAINNET,
  LITECOIN_MAINNET,
  COSMOS_HUB.chainId,
  THORCHAIN.chainId,
  CRONOS_POS.chainId,
  KASPA_MAINNET,
  TRON_MAINNET,
  TON_MAINNET,
  MONERO_MAINNET,
]);
