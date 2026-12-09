import { chainId, nativeAssetId, type AssetId, type ChainId } from '@defigents/core';

/**
 * A Cosmos SDK chain we read (ADR 0024). CAIP-2 `cosmos:<chain-id>`, the coin by its SLIP-44
 * type. Addresses are bech32 with the chain's prefix: the prefix tells the chain of a wallet.
 */
export interface CosmosChain {
  readonly chainId: ChainId;
  readonly name: string;
  /** Bech32 prefix of the accounts (`cosmos`, `thor`). */
  readonly prefix: string;
  /** Bank denomination of the coin (`uatom`, `rune`). */
  readonly denom: string;
  readonly native: AssetId;
  readonly decimals: number;
  readonly symbol: string;
  readonly coinName: string;
  /** CoinGecko's CDN (read 2026-12-03): price providers give no logo for native coins. */
  readonly logoUrl: string;
  /** Has the SDK staking module (delegations to validators, rewards, unbonding). */
  readonly staking: boolean;
}

const COSMOS_HUB_ID = chainId('cosmos', 'cosmoshub-4');
export const COSMOS_HUB: CosmosChain = {
  chainId: COSMOS_HUB_ID,
  name: 'Cosmos Hub',
  prefix: 'cosmos',
  denom: 'uatom',
  native: nativeAssetId(COSMOS_HUB_ID, 118),
  decimals: 6,
  symbol: 'ATOM',
  coinName: 'Cosmos Hub',
  logoUrl: 'https://coin-images.coingecko.com/coins/images/1481/large/cosmos_hub.png',
  staking: true,
};

const THORCHAIN_ID = chainId('cosmos', 'thorchain-1');
export const THORCHAIN: CosmosChain = {
  chainId: THORCHAIN_ID,
  name: 'THORChain',
  prefix: 'thor',
  denom: 'rune',
  native: nativeAssetId(THORCHAIN_ID, 931),
  decimals: 8,
  symbol: 'RUNE',
  coinName: 'THORChain',
  logoUrl: 'https://coin-images.coingecko.com/coins/images/6595/large/THORChain_RUNE_Token.png',
  staking: false,
};

const CRONOS_POS_ID = chainId('cosmos', 'crypto-org-chain-mainnet-1');
/**
 * Cronos POS Chain (formerly Crypto.org Chain): CRO on a Cosmos SDK chain, `cro1…` accounts,
 * 8 decimals; the same coin as CRO on the Cronos EVM chain (CoinGecko `crypto-com-chain`).
 */
export const CRONOS_POS: CosmosChain = {
  chainId: CRONOS_POS_ID,
  name: 'Cronos POS',
  prefix: 'cro',
  denom: 'basecro',
  native: nativeAssetId(CRONOS_POS_ID, 394),
  decimals: 8,
  symbol: 'CRO',
  coinName: 'Cronos',
  logoUrl: 'https://coin-images.coingecko.com/coins/images/7310/large/cro_token_logo.png',
  staking: true,
};

export const COSMOS_CHAINS: readonly CosmosChain[] = [COSMOS_HUB, THORCHAIN, CRONOS_POS];

/**
 * Public LCD (REST) endpoints, checked on 2026-12-03. Cosmos Hub: these accept height ranges in
 * transaction searches (publicnode does not) and keep about five months of blocks.
 */
export const COSMOS_HUB_LCDS: readonly { id: string; url: string }[] = [
  { id: 'polkachu', url: 'https://cosmos-api.polkachu.com' },
  { id: 'cosmos-directory', url: 'https://rest.cosmos.directory/cosmoshub' },
];
/**
 * Cronos POS: both accept height ranges in searches. On 2026-12-09 Polkachu kept about two and a
 * half months of blocks, cosmos.directory about a year: the rest comes from crypto.org's explorer.
 */
export const CRONOS_POS_LCDS: readonly { id: string; url: string }[] = [
  { id: 'polkachu', url: 'https://cryptocom-api.polkachu.com' },
  { id: 'cosmos-directory', url: 'https://rest.cosmos.directory/cryptoorgchain' },
];
/** THORChain's node API through Liquify's public gateway (Nine Realms did not answer on 2026-12-03). */
export const THORCHAIN_LCDS: readonly { id: string; url: string }[] = [
  { id: 'liquify', url: 'https://gateway.liquify.com/chain/thorchain_api' },
];

/** THORChain's indexer (Midgard) through the same public gateway, checked on 2026-12-05. */
export const THORCHAIN_MIDGARD: { id: string; url: string } = {
  id: 'liquify-midgard',
  url: 'https://gateway.liquify.com/chain/thorchain_midgard',
};
