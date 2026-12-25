import { assetId, evmChainId, walletAddress, type LiveHoldingsRequest } from '@defigents/core';

const ARBITRUM = evmChainId(42161);

/** Tokens of the live look's fixture: held ones, one the wallet does not hold, and one that is no token. */
export const LIVE_TOKENS = {
  usdc: assetId(ARBITRUM, 'erc20', '0xaf88d065e77c8cc2239327c5edb3a432268e5831'),
  usdt: assetId(ARBITRUM, 'erc20', '0xfd086bc7cd5c481dcc9c85ebe478a1c0b69fcbb9'),
  arb: assetId(ARBITRUM, 'erc20', '0x912ce59144191c1204e64559fe8253a0e49e6548'),
  /** EIP-55's test vector: an address without a contract. */
  notToken: assetId(ARBITRUM, 'erc20', '0x52908400098527886e0f7030069857d2e4169ee7'),
} as const;

/** What the fixture is recorded for: a public, well-known wallet (never the user's), vitalik.eth. */
export const LIVE_CASE: LiveHoldingsRequest = {
  wallet: walletAddress('eip155', '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045'),
  chain: ARBITRUM,
  tokens: Object.values(LIVE_TOKENS),
};
