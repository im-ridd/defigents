import type { AccountVenueSlug, ManagedWalletView } from '@defigents/api-contract';

/** What the pages say of a perp venue (ADR 0049), beyond what its account tells. */
export interface PerpVenue {
  readonly slug: AccountVenueSlug;
  readonly name: string;
  /** Which of a managed wallet's addresses is its account there. */
  readonly account: 'evmAddress' | 'solanaAddress';
  /** The wallet can place orders there from here; elsewhere its page shows the account and its funds only. */
  readonly orders: boolean;
  /** Its accounts keep a spot balance apart, which the orders do not use. */
  readonly spotBalance: boolean;
  /** Trading can be enabled only on an account that already holds funds. */
  readonly fundsFirst: boolean;
  /** What the signer's trading key can do, in one sentence. */
  readonly tradingKey: string;
  /** Where its USDC comes from and goes back to. */
  readonly chain: string;
  readonly chainName: string;
  /** Why a deposit under the minimum must not leave. */
  readonly smallDeposits: string;
  /** What it keeps of a withdrawal, in USDC. */
  readonly withdrawalFee: string;
  /** Where fake USDC comes from on its testnet, when it has a page for that. */
  readonly faucet: string | null;
}

export const PERP_VENUES = {
  hyperliquid: {
    slug: 'hyperliquid',
    name: 'Hyperliquid',
    account: 'evmAddress',
    orders: true,
    spotBalance: true,
    fundsFirst: true,
    tradingKey: 'It can place orders, never withdraw.',
    chain: 'eip155:42161',
    chainName: 'Arbitrum',
    smallDeposits: "the venue's bridge keeps smaller deposits",
    withdrawalFee: '1',
    faucet: 'https://app.hyperliquid-testnet.xyz/drip',
  },
  pacifica: {
    slug: 'pacifica',
    name: 'Pacifica',
    account: 'solanaAddress',
    orders: false,
    spotBalance: false,
    fundsFirst: false,
    tradingKey: 'It never leaves the signer, and Pacifica accepts it only from our server.',
    chain: 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp',
    chainName: 'Solana',
    smallDeposits: 'Pacifica does not credit smaller deposits',
    withdrawalFee: '1',
    faucet: null,
  },
} as const satisfies Readonly<Record<AccountVenueSlug, PerpVenue>>;

const VENUES: readonly PerpVenue[] = Object.values(PERP_VENUES);

/** The wallet has the address the venue's accounts are on. */
export function hasAccount(venue: PerpVenue, wallet: Pick<ManagedWalletView, PerpVenue['account']>): boolean {
  return wallet[venue.account] !== null;
}

/** The venue whose deposits and withdrawals go through a chain: their operations name only that. */
export function venueOnChain(chain: string): PerpVenue | undefined {
  return VENUES.find((v) => v.chain === chain);
}
