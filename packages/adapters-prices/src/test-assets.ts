import { assetId, evmChainId, nativeAssetId, type AssetId } from '@defigents/core';
import { HIVE, STEEM } from '@defigents/graphene';
import { BTC } from '@defigents/bitcoin';
import { SOL, splToken } from '@defigents/solana';
import { trc20Token, TRX } from '@defigents/tron';

/**
 * Assets priced by the recorded fixtures (shared by scripts/record-fixtures.ts and the tests):
 * native coins, well-known tokens and one address no price source knows.
 */
export const UNKNOWN_TOKEN = assetId(evmChainId(1), 'erc20', '0x000000000000000000000000000000000000dead');

export const PRICE_ASSETS: readonly AssetId[] = [
  nativeAssetId(evmChainId(1), 60),
  nativeAssetId(evmChainId(42161), 60),
  nativeAssetId(evmChainId(56), 714),
  assetId(evmChainId(1), 'erc20', '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48'),
  assetId(evmChainId(42161), 'erc20', '0xaf88d065e77c8cc2239327c5edb3a432268e5831'),
  assetId(evmChainId(42161), 'erc20', '0x82af49447d8a07e3bd95bd0d56f35241523fbab1'),
  assetId(evmChainId(8453), 'erc20', '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913'),
  SOL,
  // USDC on Solana.
  splToken('EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'),
  STEEM.native,
  STEEM.dollar,
  HIVE.native,
  HIVE.dollar,
  BTC,
  TRX,
  // USDT on Tron.
  trc20Token('TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t'),
  UNKNOWN_TOKEN,
];
