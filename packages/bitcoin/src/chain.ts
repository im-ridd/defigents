import { chainId, nativeAssetId, type AssetId, type ChainId } from '@defigents/core';

/** Bitcoin mainnet (CAIP-2 bip122: first 32 hex characters of the genesis block hash) and BTC (SLIP-44 0). */
export const BITCOIN_MAINNET: ChainId = chainId('bip122', '000000000019d6689c085ae165831e93');
export const BTC: AssetId = nativeAssetId(BITCOIN_MAINNET, 0);
export const BTC_DECIMALS = 8;
/** CoinGecko's CDN (read 2026-12-01): price providers give no logo for native coins. */
export const BTC_LOGO = 'https://coin-images.coingecko.com/coins/images/1/large/bitcoin.png';

/**
 * Public Esplora APIs: same interface, different operators. Measured on 2026-11-30: mempool.space
 * answers HTTP 429 after about 25 quick requests, Blockstream handled 90 at 2 per second, so the
 * worker asks Blockstream first.
 */
export const MEMPOOL_SPACE_API = 'https://mempool.space/api';
export const BLOCKSTREAM_API = 'https://blockstream.info/api';
