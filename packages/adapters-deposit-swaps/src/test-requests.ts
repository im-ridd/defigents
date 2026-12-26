import { DEPOSIT_SWAP_COINS, type DepositSwapRequest } from '@defigents/core';
import { BITCOIN_ADDRESS, EVM_ADDRESS } from './public-addresses.ts';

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
