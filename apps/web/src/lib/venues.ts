import type { AccountVenueSlug, AgentOperationView, ArchChain, ManagedWalletView } from '@defigents/api-contract';

/** What the pages say of a perp venue (ADR 0049), beyond what its account tells. */
export interface PerpVenue {
  readonly slug: AccountVenueSlug;
  readonly name: string;
  /** Which of a managed wallet's addresses is its account there. */
  readonly account: 'evmAddress' | 'solanaAddress' | 'archAddress';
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
  /** Where its USDC comes from and goes back to; Arch's bridge serves several chains, and its page has sheets of its own. */
  readonly chain: string;
  readonly chainName: string;
  /** Why a deposit under the minimum must not leave. */
  readonly smallDeposits: string;
  /**
   * Whether a withdrawal is asked of the venue, which pays it later with its own transaction, or is a
   * transaction of the wallet itself.
   */
  readonly withdrawal: 'request' | 'transaction';
  /** An order against a position takes from it; elsewhere it would open a second one, and is refused. */
  readonly nets: boolean;
  /** Limits may be post-only, and may close a position; elsewhere they only open one. */
  readonly bookLimits: boolean;
  /** Each order keeps its own leverage and margin, added to the position's; elsewhere there is one per market. */
  readonly leveragePerOrder: boolean;
  /** An exit set for all of a position also closes what is added later; elsewhere it keeps its size. */
  readonly exitsGrow: boolean;
  /** How an order at market is filled there, in half a sentence. */
  readonly marketOrders: string;
  /** What it keeps of a withdrawal, in USDC. */
  readonly withdrawalFee: string;
  /** How long it usually takes to credit a deposit the chain confirmed, and to pay a withdrawal it accepted; null: not known. */
  readonly depositTime: string | null;
  readonly withdrawalTime: string | null;
  /** Past this a move takes longer than usual, in milliseconds; ten minutes unless said. */
  readonly lateMs?: number;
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
    nets: true,
    bookLimits: true,
    leveragePerOrder: false,
    exitsGrow: false,
    marketOrders: "fills at the book's best prices, near the mark",
    withdrawalFee: '1',
    depositTime: 'about a minute',
    // 59 withdrawals of 2026, measured on Arbitrum: half within 4 minutes and a half, nine in ten within 6 and a half.
    withdrawalTime: '4 to 6 minutes',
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
    nets: true,
    bookLimits: true,
    leveragePerOrder: false,
    exitsGrow: false,
    marketOrders: "fills at the book's best prices, near the mark",
    withdrawalFee: '1',
    depositTime: null,
    withdrawalTime: null,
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
    nets: false,
    bookLimits: false,
    leveragePerOrder: true,
    exitsGrow: true,
    marketOrders: 'goes to the best of the exchanges behind Imperial and may take up to a minute',
    withdrawalFee: '0',
    depositTime: 'a few seconds',
    withdrawalTime: 'a few seconds',
    faucet: null,
  },
  arch: {
    slug: 'arch',
    name: 'Arch',
    account: 'archAddress',
    pollMs: 15_000,
    leverageOnlyUp: false,
    spotBalance: false,
    fundsFirst: true,
    tradingKey: 'It can place orders, never withdraw. The app renews it by itself before it ends.',
    chain: 'venue:arch',
    chainName: 'Arch',
    smallDeposits: 'its bridge takes no smaller deposits',
    withdrawal: 'request',
    nets: false,
    bookLimits: false,
    leveragePerOrder: true,
    exitsGrow: false,
    marketOrders: 'fills against Arch’s own market maker, and its take profit and stop leave right after the fill',
    withdrawalFee: '0.1',
    depositTime: null,
    // A wallet of ours has it in a minute; of another address Arch tells it 15 to 24 minutes later.
    withdrawalTime: null,
    lateMs: 30 * 60_000,
    faucet: null,
  },
} as const satisfies Readonly<Record<AccountVenueSlug, PerpVenue>>;

/** The networks Arch's bridge takes USDC from and pays it on. */
export const ARCH_CHAIN_NAMES: Readonly<Record<ArchChain, string>> = {
  'eip155:42161': 'Arbitrum',
  'eip155:8453': 'Base',
  'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp': 'Solana',
  'eip155:999': 'HyperEVM',
  'eip155:1': 'Ethereum',
};

/** What the pages say of USDC on its way to a venue or back. */
export type MoneyVenue = Pick<
  PerpVenue,
  'name' | 'chainName' | 'withdrawal' | 'withdrawalFee' | 'depositTime' | 'withdrawalTime' | 'lateMs'
>;

const VENUES: readonly PerpVenue[] = Object.values(PERP_VENUES);

/** The venue a perp is traded on, from the market's id (`venue:imperial/perp:BTC`); undefined for any other asset. */
export function venueOfMarket(market: string): PerpVenue | undefined {
  return VENUES.find((v) => market.startsWith(`venue:${v.slug}/`));
}

/** Reads a venue's slug from an address of the app; undefined for anything else. */
export function venueSlug(text: string | null): AccountVenueSlug | undefined {
  return VENUES.find((v) => v.slug === text)?.slug;
}

/** The wallet has the address the venue's accounts are on. */
export function hasAccount(
  venue: Pick<PerpVenue, 'account'>,
  wallet: Pick<ManagedWalletView, PerpVenue['account']>,
): boolean {
  return wallet[venue.account] !== null;
}

/**
 * The venue a deposit went to or a withdrawal comes from. Those of when each chain had one venue do not
 * name it: it is the first of their chain.
 */
export function venueOfOperation({
  venue,
  chain,
}: Pick<AgentOperationView, 'venue' | 'chain'>): MoneyVenue | undefined {
  if (venue === 'venue:arch') {
    const name = Object.entries(ARCH_CHAIN_NAMES).find(([id]) => id === chain)?.[1];
    return { ...PERP_VENUES.arch, chainName: name ?? chain };
  }
  if (venue !== null) return VENUES.find((v) => `venue:${v.slug}` === venue);
  return VENUES.find((v) => v.chain === chain);
}
