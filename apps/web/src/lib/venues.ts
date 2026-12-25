import type { ManagedWalletView, TradingVenueSlug } from '@defigents/api-contract';

/** What the pages say of a perp venue (ADR 0049), beyond what its account tells. */
export interface PerpVenue {
  readonly slug: TradingVenueSlug;
  readonly name: string;
  /** Which of a managed wallet's addresses is its account there. */
  readonly account: 'evmAddress' | 'solanaAddress';
  /** Where its USDC comes from and goes back to. */
  readonly chain: string;
  readonly chainName: string;
  /** What it keeps of a withdrawal, in USDC. */
  readonly withdrawalFee: string;
  /** Where fake USDC comes from on its testnet. */
  readonly faucet: string;
}

export const PERP_VENUES: Readonly<Record<TradingVenueSlug, PerpVenue>> = {
  hyperliquid: {
    slug: 'hyperliquid',
    name: 'Hyperliquid',
    account: 'evmAddress',
    chain: 'eip155:42161',
    chainName: 'Arbitrum',
    withdrawalFee: '1',
    faucet: 'https://app.hyperliquid-testnet.xyz/drip',
  },
};

/** The wallet has the address the venue's accounts are on. */
export function hasAccount(venue: PerpVenue, wallet: Pick<ManagedWalletView, PerpVenue['account']>): boolean {
  return wallet[venue.account] !== null;
}

/** The venue whose deposits and withdrawals go through a chain: their operations name only that. */
export function venueOnChain(chain: string): PerpVenue | undefined {
  return Object.values(PERP_VENUES).find((v) => v.chain === chain);
}
