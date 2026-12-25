import { assetId } from '../ids/caip.ts';
import { SOLANA_SWAP_CHAIN } from './swap-tokens.ts';
import type { VenueDepositRoute, VenueNetwork } from './venue.ts';

/**
 * How USDC reaches a Pacifica account (Agents 8-3): a call to its program on Solana, which moves the
 * USDC to its vault. Deposits under 10 USDC are not credited. The testnet has a faucet instead.
 * The signer holds its own copy of these addresses and checks every deposit against it.
 */
export const PACIFICA_DEPOSITS: Readonly<Partial<Record<VenueNetwork, VenueDepositRoute>>> = {
  mainnet: {
    method: 'program',
    chain: SOLANA_SWAP_CHAIN,
    asset: assetId(SOLANA_SWAP_CHAIN, 'token', 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'),
    bridge: 'PCFA5iYgmqK6MqPhWNKg7Yv7auX7VZ4Cx7T1eJyrAMH',
    minimum: 10_000_000n,
    decimals: 6,
  },
};
