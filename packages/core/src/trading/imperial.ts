import { assetId } from '../ids/caip.ts';
import { SOLANA_SWAP_CHAIN } from './swap-tokens.ts';
import type { VenueDepositRoute, VenueNetwork } from './venue.ts';

/**
 * How USDC reaches an Imperial account (ADR 0057): a transfer to the USDC account of the wallet's
 * profile there, an address that comes from the wallet. The first one also creates the account, with
 * Imperial's program: `bridge` names that program. Any amount is credited; the minimum is ours, for
 * less would not even pay an order. The signer holds its own copy and checks every deposit against it.
 */
export const IMPERIAL_DEPOSITS: Readonly<Partial<Record<VenueNetwork, VenueDepositRoute>>> = {
  mainnet: {
    method: 'program',
    chain: SOLANA_SWAP_CHAIN,
    asset: assetId(SOLANA_SWAP_CHAIN, 'token', 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'),
    bridge: 'pASsDHVUtgG5uomQ29SVMv1sQxon4Gi6g5bJV7KKqZ8',
    minimum: 1_000_000n,
    decimals: 6,
  },
};
