import type { DecimalString } from '../decimal.ts';
import { compareDecimals } from '../decimal-math.ts';
import type { AssetId, ChainId } from '../ids/caip.ts';
import { HYPERLIQUID } from '../smart-money/model.ts';
import { HYPERLIQUID_DEPOSITS } from './hyperliquid.ts';
import { PACIFICA } from './instrument.ts';
import { PACIFICA_DEPOSITS } from './pacifica.ts';
import type { VenueDepositRoute, VenueNetwork } from './venue.ts';

/**
 * The perp venues managed wallets trade on (ADR 0049): what tells one from another outside its
 * adapter. A wallet has one account per venue, at its EVM or at its Solana address. Which of these
 * a service serves is that service's own choice (the engine's desks, the API's contract).
 */

/** The two addresses a managed wallet may have. */
export type AccountFamily = 'eip155' | 'solana';

export interface TradingVenue {
  readonly venue: ChainId;
  /** Its name in the API's paths. */
  readonly slug: string;
  /** Its name for people: alerts, errors. */
  readonly name: string;
  /** Which of the wallet's addresses is its account there. */
  readonly accountFamily: AccountFamily;
  /**
   * The most an order that opens risk may be worth there, in USDC, under the platform's own cap:
   * for a venue still on trial (Agents 8). Null when only the platform's cap holds.
   */
  readonly openingCap: DecimalString | null;
  /**
   * How a bot may trade there (ADR 0054): with real funds only where bots were tried with them. In
   * paper it needs nothing but the venue's prices.
   */
  readonly botModes: readonly ('paper' | 'live')[];
}

export const HYPERLIQUID_VENUE: TradingVenue = {
  venue: HYPERLIQUID,
  slug: 'hyperliquid',
  name: 'Hyperliquid',
  accountFamily: 'eip155',
  openingCap: null,
  botModes: ['paper', 'live'],
};

export const PACIFICA_VENUE: TradingVenue = {
  venue: PACIFICA,
  slug: 'pacifica',
  name: 'Pacifica',
  accountFamily: 'solana',
  // It was 20 USDC until the first real orders were found again by our id (2026-12-25, ADR 0051).
  openingCap: null,
  botModes: ['paper'],
};

export const TRADING_VENUES: readonly TradingVenue[] = [HYPERLIQUID_VENUE, PACIFICA_VENUE];

/** The venue a perp is traded on, from its id; undefined for any other asset. */
export function venueOfMarket(market: AssetId): TradingVenue | undefined {
  return TRADING_VENUES.find((v) => market.startsWith(`${v.venue}/perp:`));
}

/** The market's name for people, from its id: `BTC`. */
export function marketSymbol(market: string): string {
  return market.slice(market.lastIndexOf('/') + 1).replace(/^perp:/, '');
}

/** The most an order that opens risk may be worth on the venue: the platform's cap, or its own where it is lower. */
export function openingLimit({ openingCap }: TradingVenue, platform: DecimalString): DecimalString {
  return openingCap !== null && compareDecimals(openingCap, platform) < 0 ? openingCap : platform;
}

export interface WalletAddresses {
  readonly evmAddress: string | null;
  readonly solanaAddress: string | null;
}

/**
 * The wallet's account on a venue; null when it has no address of that family. EVM addresses are
 * compared in lowercase; Solana's are base58, where the case counts, and stay as they are.
 */
export function venueAccount(venue: TradingVenue, wallet: WalletAddresses): string | null {
  if (venue.accountFamily === 'solana') return wallet.solanaAddress;
  return wallet.evmAddress?.toLowerCase() ?? null;
}

const DEPOSITS: ReadonlyMap<ChainId, Readonly<Partial<Record<VenueNetwork, VenueDepositRoute>>>> = new Map([
  [HYPERLIQUID, HYPERLIQUID_DEPOSITS],
  [PACIFICA, PACIFICA_DEPOSITS],
]);

/** How USDC reaches an account on the venue; undefined where the app has no way to deposit yet. */
export function venueDepositRoute(venue: ChainId, network: VenueNetwork): VenueDepositRoute | undefined {
  return DEPOSITS.get(venue)?.[network];
}

const VENUES_BY_DEPOSIT_CHAIN: ReadonlyMap<string, TradingVenue> = new Map(
  TRADING_VENUES.flatMap((venue) =>
    Object.values(DEPOSITS.get(venue.venue) ?? {}).map((route) => [route.chain, venue] as const),
  ),
);

/** The venue that takes deposits, and pays withdrawals, on a chain; undefined when none does. */
export function venueOfDepositChain(chain: string): TradingVenue | undefined {
  return VENUES_BY_DEPOSIT_CHAIN.get(chain);
}
