import { approvalCall, assetId, evmChainId, type CallDraft, type TransferDraft } from '@defigents/core';
import { findEvmChain } from './chains.ts';

const ARBITRUM = evmChainId(42161);
const BASE = evmChainId(8453);
/** A public, well-known wallet (never the user's): vitalik.eth. */
const VITALIK = '0xd8da6bf26964af9d7eed9e03e53415d37aa96045';
/** EIP-55's test vector: a valid address nobody uses. */
const RECIPIENT = '0x52908400098527886e0f7030069857d2e4169ee7';
const ARBITRUM_USDC = '0xaf88d065e77c8cc2239327c5edb3a432268e5831';
const BASE_USDC = assetId(BASE, 'erc20', '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913');
const ARBITRUM_ETH = findEvmChain(ARBITRUM)?.nativeAsset ?? assetId(ARBITRUM, 'slip44', '60');

/** The transfers the fixtures are recorded for: only estimated, never signed or sent. */
export const TRANSFER_CASES = {
  coin: { chain: ARBITRUM, asset: ARBITRUM_ETH, from: VITALIK, to: RECIPIENT, amount: 10n ** 12n },
  coinMax: { chain: ARBITRUM, asset: ARBITRUM_ETH, from: VITALIK, to: RECIPIENT, amount: 'max' },
  /** On Base: the L1 data fee is priced too. */
  token: { chain: BASE, asset: BASE_USDC, from: VITALIK, to: RECIPIENT, amount: 1_000_000n },
  /** A million USDC: more than the wallet holds, refused before any estimate. */
  tokenTooMuch: { chain: BASE, asset: BASE_USDC, from: VITALIK, to: RECIPIENT, amount: 10n ** 12n },
  /** USDC's contract takes no ETH: the estimate reverts. */
  reverting: { chain: ARBITRUM, asset: ARBITRUM_ETH, from: VITALIK, to: ARBITRUM_USDC, amount: 10n ** 12n },
} as const satisfies Record<string, TransferDraft>;

/** KyberSwap's router on Arbitrum: a real spender for the approval and allowance cases. */
const KYBERSWAP_ROUTER = '0x6131b5fae19ea4f9d964eac0408e4408b66337b5';
/** `transfer(RECIPIENT, 10^12)` of USDC: far more than the wallet holds, so the call reverts. */
const TOO_MUCH_USDC = `0xa9059cbb${RECIPIENT.slice(2).padStart(64, '0')}${(10n ** 12n).toString(16).padStart(64, '0')}`;

/** The calls the fixtures are recorded for (Agents 3-8): only simulated, never signed or sent. */
export const CALL_CASES = {
  /** An exact approval of 1 USDC for the router: an approval never reverts. */
  approve: {
    chain: ARBITRUM,
    from: VITALIK,
    call: approvalCall({ token: ARBITRUM_USDC, spender: KYBERSWAP_ROUTER, amount: 1_000_000n }),
  },
  reverting: {
    chain: ARBITRUM,
    from: VITALIK,
    call: { family: 'eip155', to: ARBITRUM_USDC, data: TOO_MUCH_USDC, value: 0n },
  },
} as const satisfies Record<string, CallDraft>;

export const ALLOWANCE_CASE = { chain: ARBITRUM, token: ARBITRUM_USDC, owner: VITALIK, spender: KYBERSWAP_ROUTER };
