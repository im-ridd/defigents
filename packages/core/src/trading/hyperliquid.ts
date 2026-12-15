import { assetId, chainId, type AssetId, type ChainId } from '../ids/caip.ts';
import type { VenueNetwork } from './venue.ts';

/**
 * How USDC reaches a Hyperliquid account (Agents 3-5): a plain USDC transfer on Arbitrum to the
 * venue's bridge, credited within about a minute. The bridge keeps deposits under 5 USDC.
 * The signer holds its own copy of these addresses and checks every deposit against it.
 */
export interface VenueDepositRoute {
  readonly chain: ChainId;
  readonly asset: AssetId;
  readonly bridge: string;
  /** In base units of the asset. */
  readonly minimum: bigint;
  readonly decimals: number;
}

const ARBITRUM = chainId('eip155', '42161');
const ARBITRUM_SEPOLIA = chainId('eip155', '421614');

export const HYPERLIQUID_DEPOSITS: Readonly<Record<VenueNetwork, VenueDepositRoute>> = {
  mainnet: {
    chain: ARBITRUM,
    asset: assetId(ARBITRUM, 'erc20', '0xaf88d065e77c8cc2239327c5edb3a432268e5831'),
    bridge: '0x2df1c51e09aecf9cacb7bc98cb1742757f163df7',
    minimum: 5_000_000n,
    decimals: 6,
  },
  testnet: {
    chain: ARBITRUM_SEPOLIA,
    asset: assetId(ARBITRUM_SEPOLIA, 'erc20', '0x1baabb04529d43a73232b713c0fe471f7c7334d5'),
    bridge: '0x08cfc1b6b2dcf36a1480b99353a354aa8ac56f89',
    minimum: 5_000_000n,
    decimals: 6,
  },
};
