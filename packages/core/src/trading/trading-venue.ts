import { decimal, type DecimalString } from '../decimal.ts';
import { compareDecimals } from '../decimal-math.ts';
import type { AssetId, ChainId } from '../ids/caip.ts';
import { HYPERLIQUID } from '../smart-money/model.ts';
import { HYPERLIQUID_DEPOSITS } from './hyperliquid.ts';
import { IMPERIAL_DEPOSITS } from './imperial.ts';
import { IMPERIAL, PACIFICA } from './instrument.ts';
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
  /**
   * How the trading key is approved and USDC comes back: with actions the wallet signs for the venue,
   * or with transactions of the wallet itself on the venue's chain (Imperial, ADR 0057).
   */
  readonly accountMoves: 'signed' | 'transaction';
  /**
   * One order at a time opens a position on a market, and closing means closing all of it: no share
   * of a position is closed, and nothing is added to one (Imperial).
   */
  readonly wholePositions: boolean;
}

export const HYPERLIQUID_VENUE: TradingVenue = {
  venue: HYPERLIQUID,
  slug: 'hyperliquid',
  name: 'Hyperliquid',
  accountFamily: 'eip155',
  openingCap: null,
  botModes: ['paper', 'live'],
  accountMoves: 'signed',
  wholePositions: false,
};

export const PACIFICA_VENUE: TradingVenue = {
  venue: PACIFICA,
  slug: 'pacifica',
  name: 'Pacifica',
  accountFamily: 'solana',
  // It was 20 USDC until the first real orders were found again by our id (2026-12-25, ADR 0051).
  openingCap: null,
  botModes: ['paper'],
  accountMoves: 'signed',
  wholePositions: false,
};

export const IMPERIAL_VENUE: TradingVenue = {
  venue: IMPERIAL,
  slug: 'imperial',
  name: 'Imperial',
  accountFamily: 'solana',
  // Until the first real orders were found again after they were sent (ADR 0057); its smallest is 15.
  openingCap: decimal('20'),
  botModes: [],
  accountMoves: 'transaction',
  wholePositions: true,
};

export const TRADING_VENUES: readonly TradingVenue[] = [HYPERLIQUID_VENUE, PACIFICA_VENUE, IMPERIAL_VENUE];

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
  [IMPERIAL, IMPERIAL_DEPOSITS],
]);

/** How USDC reaches an account on the venue; undefined where the app has no way to deposit yet. */
export function venueDepositRoute(venue: ChainId, network: VenueNetwork): VenueDepositRoute | undefined {
  return DEPOSITS.get(venue)?.[network];
}

/**
 * The venue a stored move of USDC goes to or comes from. Moves written before two venues shared a
 * chain do not name it: the first venue that took deposits on their chain is theirs.
 */
export function venueOfMove(venue: string | null, chain: string): TradingVenue | undefined {
  if (venue !== null) return TRADING_VENUES.find((v) => v.venue === venue);
  return TRADING_VENUES.find((v) =>
    Object.values(DEPOSITS.get(v.venue) ?? {}).some((route: VenueDepositRoute) => route.chain === chain),
  );
}
