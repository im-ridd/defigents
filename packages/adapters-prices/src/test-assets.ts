import {
  assetId,
  evmChainId,
  nativeAssetId,
  type AssetId,
  type CandleRequest,
  type ChartAsset,
  type DailyPriceRequest,
} from '@defigents/core';
import { HIVE, STEEM } from '@defigents/graphene';
import { BTC } from '@defigents/bitcoin';
import { SOL, splToken } from '@defigents/solana';
import { TON, TON_MAINNET } from '@defigents/ton';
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
  TON,
  // USDT on TON.
  assetId(TON_MAINNET, 'jetton', '0.b113a994b5024a16719f69139328eb759596c38a25f59028b146fecdc3621dfe'),
  UNKNOWN_TOKEN,
];

/** No token has this mint (it is the System Program). */
export const UNKNOWN_SPL_TOKEN = splToken('11111111111111111111111111111111');

/** Solana assets for Jupiter: native SOL, well-known tokens (USDC, BONK, JUP) and an unknown mint. */
export const SOLANA_PRICE_ASSETS: readonly AssetId[] = [
  SOL,
  splToken('EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'),
  splToken('DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263'),
  splToken('JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN'),
  UNKNOWN_SPL_TOKEN,
];

/** Past prices recorded by scripts/record-history.ts. */
export const HISTORY_REQUESTS: readonly DailyPriceRequest[] = [
  { asset: BTC, from: new Date(Date.UTC(2022, 4, 4)), days: 5 },
  { asset: STEEM.native, from: new Date(Date.UTC(2020, 0, 1)), days: 3 },
  { asset: UNKNOWN_TOKEN, from: new Date(Date.UTC(2024, 0, 1)), days: 3 },
];

/**
 * Candle requests of the recorded fixtures (shared by scripts/record-candles.ts and the tests):
 * ETH on two networks (one Binance market), STEEM, USDC (no market: DefiLlama), and a token no
 * source knows. Fixed start, so the recorded URLs replay.
 */
export const CANDLE_FROM = new Date(Date.UTC(2026, 11, 2, 0));
export const CANDLE_ASSETS: readonly ChartAsset[] = [
  { asset: nativeAssetId(evmChainId(1), 60), symbol: 'ETH' },
  { asset: assetId(evmChainId(42161), 'erc20', '0x82af49447d8a07e3bd95bd0d56f35241523fbab1'), symbol: 'WETH' },
  { asset: STEEM.native, symbol: 'STEEM' },
  { asset: assetId(evmChainId(1), 'erc20', '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48'), symbol: 'USDC' },
];
export const CANDLE_REQUEST: CandleRequest = { assets: CANDLE_ASSETS, interval: '1h', from: CANDLE_FROM, count: 6 };
/** A coin no longer traded on Binance: its last candle is months old. */
export const STALE_CANDLE_REQUEST: CandleRequest = {
  assets: [{ asset: TON, symbol: 'TON' }],
  interval: '1d',
  // Its last days of trading.
  from: new Date(Date.UTC(2026, 5, 25)),
  count: 3,
};
