import { chainId, nativeAssetId, type AssetId, type ChainId } from '@defigents/core';
import { BITCOIN_MAINNET, BTC, BTC_DECIMALS, BTC_LOGO } from './chain.ts';

export type ScriptType = 'p2pkh' | 'p2sh-p2wpkh' | 'p2wpkh' | 'p2tr';

/**
 * A UTXO chain read through an Esplora API (Bitcoin, Litecoin): its coin and how its addresses
 * and extended public keys are written.
 */
export interface UtxoNetwork {
  readonly chainId: ChainId;
  readonly native: AssetId;
  readonly decimals: number;
  readonly symbol: string;
  readonly name: string;
  /** CoinGecko's CDN: price providers give no logo for native coins. */
  readonly logoUrl: string;
  /** Base58 version bytes of P2PKH and P2SH addresses written by the app. */
  readonly p2pkh: number;
  readonly p2sh: number;
  /** Base58 versions accepted when the user pastes an address. */
  readonly base58: ReadonlySet<number>;
  /** Bech32 prefix of SegWit addresses (`bc`, `ltc`). */
  readonly hrp: string;
  /** Extended public key prefixes, their version bytes and the script types each may stand for. */
  readonly keys: Readonly<Record<string, { readonly public: number; readonly scripts: readonly ScriptType[] }>>;
}

export const BITCOIN: UtxoNetwork = {
  chainId: BITCOIN_MAINNET,
  native: BTC,
  decimals: BTC_DECIMALS,
  symbol: 'BTC',
  name: 'Bitcoin',
  logoUrl: BTC_LOGO,
  p2pkh: 0x00,
  p2sh: 0x05,
  base58: new Set([0x00, 0x05]),
  hrp: 'bc',
  keys: {
    // Most used first: the ambiguous prefix is most often a SegWit account nowadays.
    xpub: { public: 0x0488b21e, scripts: ['p2wpkh', 'p2pkh', 'p2tr', 'p2sh-p2wpkh'] },
    ypub: { public: 0x049d7cb2, scripts: ['p2sh-p2wpkh'] },
    zpub: { public: 0x04b24746, scripts: ['p2wpkh'] },
  },
};

/** Litecoin mainnet (CAIP-2 bip122: first 32 hex characters of the genesis block hash) and LTC (SLIP-44 2). */
export const LITECOIN_MAINNET: ChainId = chainId('bip122', '12a765e31ffd4059bada1e25190f6e98');
export const LTC: AssetId = nativeAssetId(LITECOIN_MAINNET, 2);

/**
 * Litecoin (block 1b-9): `L…` P2PKH (0x30), `M…` P2SH (0x32), `ltc1…` SegWit. Old P2SH addresses
 * written with Bitcoin's `3…` are read as Bitcoin. Account keys: `Ltub` (wallets such as Ledger
 * Live export every account with it), `Mtub` (nested SegWit), and the Bitcoin prefixes some
 * wallets use for Litecoin too. Taproot is left out: hardly used on Litecoin, and each script type
 * costs twenty calls.
 */
export const LITECOIN: UtxoNetwork = {
  chainId: LITECOIN_MAINNET,
  native: LTC,
  decimals: 8,
  symbol: 'LTC',
  name: 'Litecoin',
  logoUrl: 'https://coin-images.coingecko.com/coins/images/2/large/litecoin.png',
  p2pkh: 0x30,
  p2sh: 0x32,
  base58: new Set([0x30, 0x32]),
  hrp: 'ltc',
  keys: {
    Ltub: { public: 0x019da462, scripts: ['p2wpkh', 'p2pkh', 'p2sh-p2wpkh'] },
    Mtub: { public: 0x01b26ef6, scripts: ['p2sh-p2wpkh', 'p2wpkh'] },
    xpub: { public: 0x0488b21e, scripts: ['p2wpkh', 'p2pkh', 'p2sh-p2wpkh'] },
    ypub: { public: 0x049d7cb2, scripts: ['p2sh-p2wpkh'] },
    zpub: { public: 0x04b24746, scripts: ['p2wpkh'] },
  },
};

/** litecoinspace.org: an Esplora API for Litecoin (no key; checked live on 2026-12-05). */
export const LITECOINSPACE_API = 'https://litecoinspace.org/api';
