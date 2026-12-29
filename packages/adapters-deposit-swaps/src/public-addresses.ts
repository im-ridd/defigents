import { DEPOSIT_SWAP_COINS, type AssetId } from '@defigents/core';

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

/** Where a quote says our fee would go: placeholders, since a quote collects no fee. */
export const QUOTE_FEE_ACCOUNTS = { nearIntents: 'wrap.near', relay: EVM_ADDRESS } as const;
