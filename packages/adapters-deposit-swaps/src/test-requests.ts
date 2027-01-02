import { DEPOSIT_SWAP_COINS, type AssetId, type DepositSwapRequest } from '@defigents/core';
import { BITCOIN_ADDRESS, EVM_ADDRESS, QUOTE_FEE_ACCOUNTS, SOLANA_ADDRESS } from './public-addresses.ts';

const { btc, eth, sol, ltc, usdcArbitrum, usdcEthereum } = DEPOSIT_SWAP_COINS;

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

/**
 * 40 TRX for LTC: of THORChain, which takes an amount only when it can go down a little to name the swap (ADR 0068),
 * and 0.02 BTC cannot. Then a fiftieth of a TRX, and a billion.
 */
const TRON_TO_LITECOIN: DepositSwapRequest = {
  sell: 'tron:728126428/slip44:195' as AssetId,
  buy: ltc.asset,
  amount: 40_000_000n,
  recipient: 'LVg2kJoFNg45Nbpy53h7Fe1wKyeXVRhMH9',
  refundTo: 'TNXoiAJ3dct8Fjg4M9fkLFh9S2v9TXc32G',
  appFeeBps: 0,
};
export const THORCHAIN_REQUESTS = {
  request: TRON_TO_LITECOIN,
  withFee: { ...TRON_TO_LITECOIN, appFeeBps: 40 },
  /** As it is opened: with an account for our fee, here a public one. */
  toOpen: { ...TRON_TO_LITECOIN, appFeeBps: 114, feeTo: QUOTE_FEE_ACCOUNTS.thorchain },
  tooSmall: { ...TRON_TO_LITECOIN, amount: 20_000n },
  tooLarge: { ...TRON_TO_LITECOIN, amount: 1_000_000_000_000_000n },
};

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
