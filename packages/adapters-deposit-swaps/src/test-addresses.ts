import { DEPOSIT_SWAP_COINS, type DepositSwapRequest } from '@defigents/core';

/**
 * Public addresses the fixtures are asked for: no order is made, so nothing is ever sent to them. Never
 * a user's wallet. Some famous addresses do not work here: Relay's checks block them.
 */

/** The first Bitcoin address ever used (genesis block). */
export const BITCOIN_ADDRESS = '1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa';
/** The public address of the swap fixtures of Agents 3-8. */
export const EVM_ADDRESS = '0x52908400098527886E0F7030069857D2E4169EE7';
/** Where the fixtures say our fee goes: placeholders, no fee is ever collected by a quote. */
export const NEAR_FEE_ACCOUNT = 'wrap.near';

const { btc, eth } = DEPOSIT_SWAP_COINS;

/** 0.02 BTC for ETH, the pair every service has. */
export const BITCOIN_TO_ETHER: DepositSwapRequest = {
  sell: btc.asset,
  buy: eth.asset,
  amount: 2_000_000n,
  recipient: EVM_ADDRESS,
  refundTo: BITCOIN_ADDRESS,
  appFeeBps: 0,
};
/** Ten satoshis: too little for anyone. */
export const TOO_SMALL: DepositSwapRequest = { ...BITCOIN_TO_ETHER, amount: 10n };
/** 10,000 BTC: too much for anyone. */
export const TOO_LARGE: DepositSwapRequest = { ...BITCOIN_TO_ETHER, amount: 1_000_000_000_000n };
export const WITH_FEE: DepositSwapRequest = { ...BITCOIN_TO_ETHER, appFeeBps: 40 };
