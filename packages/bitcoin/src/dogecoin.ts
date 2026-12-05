import { chainId, nativeAssetId, type AssetId, type ChainId } from '@defigents/core';
import { sha256 } from '@noble/hashes/sha2';
import { createBase58check } from '@scure/base';
import { BITCOIN_MAINNET } from './chain.ts';
import { isExtendedKey, isValidBitcoinWallet, isValidLitecoinWallet } from './derivation.ts';
import { LITECOIN, LITECOIN_MAINNET } from './network.ts';

/**
 * Dogecoin mainnet (CAIP-2 bip122: first 32 hex characters of the genesis block hash) and DOGE
 * (SLIP-44 3). Same family as Bitcoin (ADR 0023): a wallet's chain is told by its address.
 */
export const DOGECOIN_MAINNET: ChainId = chainId('bip122', '1a91e3dace36e2be3bf030a65679fe82');
export const DOGE: AssetId = nativeAssetId(DOGECOIN_MAINNET, 3);
export const DOGE_DECIMALS = 8;
/** CoinGecko's CDN (read 2026-12-03): price providers give no logo for native coins. */
export const DOGE_LOGO = 'https://coin-images.coingecko.com/coins/images/5/large/dogecoin.png';
/** BlockCypher's Dogecoin API (no key needed; 3 calls a second, 100 an hour). */
export const BLOCKCYPHER_DOGE_API = 'https://api.blockcypher.com/v1/doge/main';

const base58check = createBase58check(sha256);
/** Version bytes of Dogecoin's base58 addresses: P2PKH (D…) and P2SH (A… or 9…). */
const DOGE_VERSIONS: ReadonlySet<number> = new Set([0x1e, 0x16]);

/** True when `text` is a Dogecoin mainnet address with a valid checksum. */
export function isValidDogecoinAddress(text: string): boolean {
  if (!/^[DA9]/.test(text)) return false;
  try {
    const payload = base58check.decode(text);
    return payload.length === 21 && DOGE_VERSIONS.has(payload[0] ?? -1);
  } catch {
    return false;
  }
}

/** A wallet of the bip122 family as the user may paste it: Bitcoin, Litecoin (address or key) or a Dogecoin address. */
export function isValidBip122Wallet(text: string): boolean {
  return isValidDogecoinAddress(text) || isValidBitcoinWallet(text) || isValidLitecoinWallet(text);
}

/** Litecoin's own addresses and keys: `L…`, `M…`, `ltc1…`, `Ltub`, `Mtub`. */
const LITECOIN_ONLY = /^(L|M|ltc1)/i;

/**
 * The chains a bip122 wallet may live on (ADR 0023): its address tells, except for an account key
 * with a Bitcoin prefix (`xpub`, `ypub`, `zpub`), which some wallets use for Litecoin too: such a
 * key is looked for on both, and the chains with transactions count.
 */
export function bip122ChainsOf(address: string): ChainId[] {
  if (/^[DA9]/.test(address)) return [DOGECOIN_MAINNET];
  if (LITECOIN_ONLY.test(address)) return [LITECOIN_MAINNET];
  if (isExtendedKey(address) && isExtendedKey(address, LITECOIN)) return [BITCOIN_MAINNET, LITECOIN_MAINNET];
  return [BITCOIN_MAINNET];
}
