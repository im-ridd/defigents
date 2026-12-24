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
 * Gate timing for TronGrid (measured with a key on 2026-12-24): each second of the clock has 500
 * credits, and an account costs more than half of them. Past those it answers HTTP 429 without
 * Retry-After and refuses every call for 30 s (without a key: 300 credits and 5 s). So: calls spaced
 * out, and one retry, once the suspension is over.
 */
export const TRONGRID_GATE = { minIntervalMs: 400, baseDelayMs: 31_000, maxDelayMs: 31_000 } as const;

export function trc20Token(contract: string): AssetId {
  return assetId(TRON_MAINNET, 'trc20', contract);
}
