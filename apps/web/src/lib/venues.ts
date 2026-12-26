import type { AccountVenueSlug, AgentOperationView, ManagedWalletView } from '@defigents/api-contract';

/** What the pages say of a perp venue (ADR 0049), beyond what its account tells. */
export interface PerpVenue {
  readonly slug: AccountVenueSlug;
  readonly name: string;
  /** Which of a managed wallet's addresses is its account there. */
  readonly account: 'evmAddress' | 'solanaAddress';
  /**
   * How often its account and marks are read again while they show, in milliseconds. A venue that
   * counts the readings strictly is asked less often.
   */
  readonly pollMs: number;
  /** With a position open, its leverage can go up but not down. */
  readonly leverageOnlyUp: boolean;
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
  /**
   * Whether a withdrawal is asked of the venue, which pays it later with its own transaction, or is a
   * transaction of the wallet itself.
   */
  readonly withdrawal: 'request' | 'transaction';
  /** One order opens a position, and closing means closing all of it: no shares, no additions, no post-only. */
  readonly wholePositions: boolean;
  /** How an order at market is filled there, in half a sentence. */
  readonly marketOrders: string;
  /** Its trading key can be taken away again. */
  readonly keyRemovable: boolean;
  /** What it keeps of a withdrawal, in USDC. */
  readonly withdrawalFee: string;
  /** How long it takes to credit a deposit the chain confirmed, and to pay a withdrawal it accepted. */
  readonly depositTime: string;
  readonly withdrawalTime: string;
  /** Where fake USDC comes from on its testnet, when it has a page for that. */
  readonly faucet: string | null;
}

export const PERP_VENUES = {
  hyperliquid: {
    slug: 'hyperliquid',
    name: 'Hyperliquid',
    account: 'evmAddress',
    pollMs: 5000,
    leverageOnlyUp: false,
    spotBalance: true,
    fundsFirst: true,
    tradingKey: 'It can place orders, never withdraw.',
    chain: 'eip155:42161',
    chainName: 'Arbitrum',
    smallDeposits: "the venue's bridge keeps smaller deposits",
    withdrawal: 'request',
    wholePositions: false,
    marketOrders: "fills at the book's best prices, near the mark",
    keyRemovable: false,
    withdrawalFee: '1',
    depositTime: 'Hyperliquid usually credits it in about a minute.',
    // 59 withdrawals of 2026, measured on Arbitrum: half within 4 minutes and a half, nine in ten within 6 and a half.
    withdrawalTime: 'Hyperliquid usually pays in 4 to 6 minutes.',
    faucet: 'https://app.hyperliquid-testnet.xyz/drip',
  },
  pacifica: {
    slug: 'pacifica',
    name: 'Pacifica',
    account: 'solanaAddress',
    pollMs: 15_000,
    leverageOnlyUp: true,
    spotBalance: false,
    fundsFirst: false,
    tradingKey: 'It never leaves the signer, and Pacifica accepts it only from our server.',
    chain: 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp',
    chainName: 'Solana',
    smallDeposits: 'Pacifica does not credit smaller deposits',
    withdrawal: 'request',
    wholePositions: false,
    marketOrders: "fills at the book's best prices, near the mark",
    keyRemovable: false,
    withdrawalFee: '1',
    depositTime: 'Pacifica credits it by itself.',
    withdrawalTime: 'Pacifica pays it by itself, and does not say how long it takes.',
    faucet: null,
  },
  imperial: {
    slug: 'imperial',
    name: 'Imperial',
    account: 'solanaAddress',
    pollMs: 15_000,
    leverageOnlyUp: false,
    spotBalance: false,
    fundsFirst: true,
    tradingKey: 'It can place orders, never withdraw.',
    chain: 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp',
    chainName: 'Solana',
    smallDeposits: 'smaller deposits are not worth their network fee',
    withdrawal: 'transaction',
    wholePositions: true,
    marketOrders: 'goes to the best of the exchanges behind Imperial and may take up to a minute',
    keyRemovable: true,
    withdrawalFee: '0',
    depositTime: 'The account shows it in a few seconds.',
    withdrawalTime: 'The wallet shows it in a few seconds.',
    faucet: null,
  },
} as const satisfies Readonly<Record<AccountVenueSlug, PerpVenue>>;

const VENUES: readonly PerpVenue[] = Object.values(PERP_VENUES);

/** Reads a venue's slug from an address of the app; undefined for anything else. */
export function venueSlug(text: string | null): AccountVenueSlug | undefined {
  return VENUES.find((v) => v.slug === text)?.slug;
}

/** The wallet has the address the venue's accounts are on. */
export function hasAccount(venue: PerpVenue, wallet: Pick<ManagedWalletView, PerpVenue['account']>): boolean {
  return wallet[venue.account] !== null;
}

/**
 * The venue a deposit went to or a withdrawal comes from. Those of when each chain had one venue do not
 * name it: it is the first of their chain.
 */
export function venueOfOperation({ venue, chain }: Pick<AgentOperationView, 'venue' | 'chain'>): PerpVenue | undefined {
  if (venue !== null) return VENUES.find((v) => `venue:${v.slug}` === venue);
  return VENUES.find((v) => v.chain === chain);
}
