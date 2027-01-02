import { DEPOSIT_SWAP_COINS, SWAP_OWN_COINS, type AssetId } from '@defigents/core';

/**
 * Public addresses to ask prices for, in the tests and in the quote comparison (docs/piani/fase-swap.md):
 * no order is made, so nothing is ever sent to them. Never a user's wallet. Some famous addresses do not
 * work here: Relay's checks block them.
 */

/** The first Bitcoin address ever used (genesis block). */
export const BITCOIN_ADDRESS = '1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa';
/** The public address of the swap fixtures of Agents 3-8. */
export const EVM_ADDRESS = '0x52908400098527886E0F7030069857D2E4169EE7';
export const SOLANA_ADDRESS = '5Q544fKrFoe6tsEbD7S8EmxGTJYAKtTVhAW5Q5pge4j1';

const { btc, eth, sol, ltc, usdtTron, usdcArbitrum, xmr, ethArbitrum, usdcEthereum, usdcSolana } = DEPOSIT_SWAP_COINS;

/** Who would receive, or be refunded, each coin. */
export const QUOTE_ADDRESSES: ReadonlyMap<AssetId, string> = new Map([
  [btc.asset, BITCOIN_ADDRESS],
  [eth.asset, EVM_ADDRESS],
  [usdcArbitrum.asset, EVM_ADDRESS],
  [ethArbitrum.asset, EVM_ADDRESS],
  [usdcEthereum.asset, EVM_ADDRESS],
  // Well-known public addresses of these networks.
  [sol.asset, SOLANA_ADDRESS],
  [usdcSolana.asset, SOLANA_ADDRESS],
  [ltc.asset, 'LVg2kJoFNg45Nbpy53h7Fe1wKyeXVRhMH9'],
  [usdtTron.asset, 'TNXoiAJ3dct8Fjg4M9fkLFh9S2v9TXc32G'],
  // Only Exolix has Monero, and its rates are not asked for an address.
  [xmr.asset, 'not-asked'],
]);

/** The prefix of every asset of a network, from its own coin. */
const on = (coin: AssetId): string => coin.slice(0, coin.indexOf('/') + 1);

const ADDRESSES_BY_NETWORK: readonly (readonly [prefix: string, address: string])[] = [
  ['eip155:', EVM_ADDRESS],
  ['solana:', SOLANA_ADDRESS],
  ['tron:', 'TNXoiAJ3dct8Fjg4M9fkLFh9S2v9TXc32G'],
  [on(SWAP_OWN_COINS.doge), 'DH5yaieqoZN36fDVciNyRueRGvGLR3mr7L'],
  // The contract of USDT on TON.
  [on(SWAP_OWN_COINS.ton), 'EQCxE6mUtQJKFnGfaROTKOt1lZbDiiX1kCixRv7Nw2Id_sDs'],
  // The examples of the two specifications, cashaddr and CIP-19.
  [on(SWAP_OWN_COINS.bch), 'bitcoincash:qpm2qsznhks23z7629mms6s4cwef74vcwvy22gdx6a'],
  [on(SWAP_OWN_COINS.ada), 'addr1vx2fxv2umyhttkxyxp8x0dlpdt3k6cwng5pxj3jhsydzers66hrl8'],
  // Nobody's: a hash of zeros.
  [on(SWAP_OWN_COINS.dash), 'XagqqFetxiDb9wbartKDrXgnqLah6SqX2S'],
  // One of the public funds of Zcash.
  [on(SWAP_OWN_COINS.zec), 't3ev37Q2uL1sfTsiJQJiWJoFzQpDhmnUwYo'],
  // The account all the others of NEAR come from, and the contract of Ekubo, an exchange on Starknet.
  [on(SWAP_OWN_COINS.near), 'near'],
  [on(SWAP_OWN_COINS.strk), '0x00000005dd3d2f4429af886cd1a3b08289dbcea99a294197e9eb43b0e0325b4b'],
  // An account of XRP that nobody can open, and one of the foundation of Stellar, from its own stellar.toml: a token
  // goes only to who asked for it, as it did for USDC, and the accounts of exchanges are refused.
  [on(SWAP_OWN_COINS.xrp), 'rrrrrrrrrrrrrrrrrrrrBZbvji'],
  [on(SWAP_OWN_COINS.xlm), 'GATL3ETTZ3XDGFXX2ELPIKCZL7S5D2HY3VK4T7LRPD6DW5JOLAEZSZBA'],
  // The accounts of the networks themselves.
  [on(SWAP_OWN_COINS.sui), `0x${'2'.padStart(64, '0')}`],
  [on(SWAP_OWN_COINS.apt), `0x${'1'.padStart(64, '0')}`],
];

/** The same for any coin of the lists; undefined on a network we have no address for. */
export const quoteAddress = (asset: AssetId): string | undefined =>
  QUOTE_ADDRESSES.get(asset) ?? ADDRESSES_BY_NETWORK.find(([prefix]) => asset.startsWith(prefix))?.[1];

/** Where a quote says our fee would go: placeholders, since a quote collects no fee. */
export const QUOTE_FEE_ACCOUNTS = {
  nearIntents: 'wrap.near',
  relay: EVM_ADDRESS,
  /** THORChain's own reserve. */
  thorchain: 'thor1dheycdevq39qlkxs2a6wuuzyn4aqxhve4qxtxt',
} as const;
