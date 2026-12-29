import { DEPOSIT_SWAP_COINS, type DepositSwapRequest } from '@defigents/core';
import { BITCOIN_ADDRESS, EVM_ADDRESS, SOLANA_ADDRESS } from './public-addresses.ts';

const { btc, eth, sol, usdcArbitrum, usdcEthereum } = DEPOSIT_SWAP_COINS;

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

/** Around a thousand dollars of USDC from Arbitrum; a billion is more than any of them moves at once. */
const usdcFromArbitrum = (buy: DepositSwapRequest['buy'], recipient: string) => {
  const quoted: DepositSwapRequest = {
    sell: usdcArbitrum.asset,
    buy,
    amount: 1_000_000_000n,
    recipient,
    refundTo: EVM_ADDRESS,
    appFeeBps: 0,
  };
  return { quoted, tooSmall: { ...quoted, amount: 10n }, tooLarge: { ...quoted, amount: 1_000_000_000_000_000n } };
};
/** What the routes between networks are asked (ADR 0063). */
export const ROUTE_REQUESTS = {
  across: usdcFromArbitrum(usdcEthereum.asset, EVM_ADDRESS),
  mayan: usdcFromArbitrum(sol.asset, SOLANA_ADDRESS),
};
