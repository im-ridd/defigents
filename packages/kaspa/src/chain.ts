import { chainId, nativeAssetId, type AssetId, type ChainId } from '@defigents/core';

/**
 * Kaspa mainnet (ADR 0025). CAIP-2 has no Kaspa namespace yet: `kaspa:mainnet`, the coin by its
 * SLIP-44 type (111111). Amounts in sompi (10^-8 KAS).
 */
export const KASPA_MAINNET: ChainId = chainId('kaspa', 'mainnet');
export const KAS: AssetId = nativeAssetId(KASPA_MAINNET, 111111);
export const KAS_DECIMALS = 8;
/** CoinGecko's CDN (read 2026-12-03): price providers give no logo for native coins. */
export const KAS_LOGO = 'https://coin-images.coingecko.com/coins/images/25751/large/kaspa-icon-exchanges.png';
/** The public REST API of the Kaspa community (no key). */
export const KASPA_API = 'https://api.kaspa.org';
/** Addresses are stored without their `kaspa:` prefix; the API wants it. */
export const KASPA_PREFIX = 'kaspa';
