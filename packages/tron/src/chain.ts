import { assetId, chainId, nativeAssetId, type AssetId, type ChainId } from '@defigents/core';

/**
 * Tron mainnet: CAIP-2 `tron:728126428` (ChainAgnostic namespaces, tron/caip2.md: the last 4 bytes of
 * the genesis hash, 0x2b6653dc, in decimal). Addresses are base58check "T…" (tron/caip10.md).
 * TRX uses SLIP-44 195. No CAIP-19 document exists for Tron yet: TRC-20 tokens use the asset
 * namespace `trc20` with the contract's base58 address (ADR 0010).
 */
export const TRON_MAINNET: ChainId = chainId('tron', '728126428');
export const TRX: AssetId = nativeAssetId(TRON_MAINNET, 195);
export const TRX_DECIMALS = 6;
/** CoinGecko's CDN (read 2026-12-01): price providers give no logo for native coins. */
export const TRX_LOGO = 'https://coin-images.coingecko.com/coins/images/1094/large/photo_2026-04-13_09-59-16.png';

export const TRONGRID_API = 'https://api.trongrid.io';

/**
 * Gate timing for TronGrid (measured on 2026-11-30): without a key it allows 300 credits/s, then
 * suspends the client for 5 s with HTTP 429 and no Retry-After. So: calls spaced out, and the first
 * retry only after the suspension is over.
 */
export const TRONGRID_GATE = { minIntervalMs: 400, baseDelayMs: 6000, maxDelayMs: 15_000 } as const;

export function trc20Token(contract: string): AssetId {
  return assetId(TRON_MAINNET, 'trc20', contract);
}
