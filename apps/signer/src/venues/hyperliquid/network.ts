import type { HyperliquidNetwork } from './signing.ts';

/** Hyperliquid as the signer knows it, per network (spike 3-2): constants, never from a request. */

export const HYPERLIQUID = 'venue:hyperliquid';

/** The name of the trading key the signer approves: a new one with the same name replaces it. */
export const AGENT_NAME = 'defigents';

/** Deposits under 5 USDC are lost by the bridge (6 decimals). */
export const MIN_DEPOSIT = 5_000_000n;

export interface HyperliquidConstants {
  /** As user-signed actions write it. */
  chain: 'Mainnet' | 'Testnet';
  /** The EIP-712 chain id of user-signed actions (Arbitrum and Arbitrum Sepolia). */
  signatureChainId: bigint;
  /** Deposits: native USDC sent to the Bridge2 contract on Arbitrum, credited to the sender. */
  deposit: { chainId: bigint; usdc: string; bridge: string };
}

export const HYPERLIQUID_NETWORKS: Readonly<Record<HyperliquidNetwork, HyperliquidConstants>> = {
  mainnet: {
    chain: 'Mainnet',
    signatureChainId: 0xa4b1n,
    deposit: {
      chainId: 42_161n,
      usdc: '0xaf88d065e77c8cc2239327c5edb3a432268e5831',
      bridge: '0x2df1c51e09aecf9cacb7bc98cb1742757f163df7',
    },
  },
  testnet: {
    chain: 'Testnet',
    signatureChainId: 0x66eeen,
    deposit: {
      chainId: 421_614n,
      usdc: '0x1baabb04529d43a73232b713c0fe471f7c7334d5',
      bridge: '0x08cfc1b6b2dcf36a1480b99353a354aa8ac56f89',
    },
  },
};

export const hexChainId = (id: bigint): string => `0x${id.toString(16)}`;
