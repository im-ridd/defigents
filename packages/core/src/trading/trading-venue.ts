import { decimal, type DecimalString } from '../decimal.ts';
import { compareDecimals } from '../decimal-math.ts';
import type { AssetId, ChainId } from '../ids/caip.ts';
import { HYPERLIQUID } from '../smart-money/model.ts';
import { HYPERLIQUID_DEPOSITS } from './hyperliquid.ts';
import { IMPERIAL_DEPOSITS } from './imperial.ts';
import { ARCH, IMPERIAL, PACIFICA } from './instrument.ts';
import { PACIFICA_DEPOSITS } from './pacifica.ts';
import type { VenueDepositRoute, VenueNetwork } from './venue.ts';

/**
 * The perp venues managed wallets trade on (ADR 0049): what tells one from another outside its
 * adapter. A wallet has one account per venue, at its EVM, its Solana or its Arch address. Which of these
 * a service serves is that service's own choice (the engine's desks, the API's contract).
 */

/** The addresses a managed wallet may have; the one on Arch is a key of its own (ADR 0060). */
export type AccountFamily = 'eip155' | 'solana' | 'arch';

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
   * An order against an open position takes from it. Elsewhere it would open a second one next to it
   * (Imperial), or the venue refuses it for bringing margin of its own (Arch): it is refused here, and
   * only closing makes a position smaller.
   */
  readonly nets: boolean;
  /** Limit orders may be post-only, and may close a position. Elsewhere they only open one. */
  readonly bookLimits: boolean;
  /**
   * An order at market takes its take profit and stop with it. Elsewhere (Arch) only a limit does, and
   * the exits of an order at market leave right after it filled.
   */
  readonly exitsWithMarket: boolean;
}

export const HYPERLIQUID_VENUE: TradingVenue = {
  venue: HYPERLIQUID,
  slug: 'hyperliquid',
  name: 'Hyperliquid',
  accountFamily: 'eip155',
  openingCap: null,
  botModes: ['paper', 'live'],
  accountMoves: 'signed',
  nets: true,
  bookLimits: true,
  exitsWithMarket: true,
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
  nets: true,
  bookLimits: true,
  exitsWithMarket: true,
};

export const IMPERIAL_VENUE: TradingVenue = {
  venue: IMPERIAL,
  slug: 'imperial',
  name: 'Imperial',
  accountFamily: 'solana',
  // It was 20 USDC until every real order sent from here was found again (2026-12-27, ADR 0057).
  openingCap: null,
  botModes: [],
  accountMoves: 'transaction',
  nets: false,
  bookLimits: false,
  exitsWithMarket: true,
};

export const ARCH_VENUE: TradingVenue = {
  venue: ARCH,
  slug: 'arch',
  name: 'Arch',
  accountFamily: 'arch',
  // Until every real order sent from here is found again (Agents 9-6b, ADR 0060).
  openingCap: decimal('20'),
  botModes: [],
  // The trading key; its USDC moves through its bridge, with a service of its own.
  accountMoves: 'signed',
  nets: false,
  bookLimits: false,
  exitsWithMarket: false,
};

export const TRADING_VENUES: readonly TradingVenue[] = [HYPERLIQUID_VENUE, PACIFICA_VENUE, IMPERIAL_VENUE, ARCH_VENUE];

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
  /** Its account on Arch, once enabled there. */
  readonly archAddress?: string | null | undefined;
}

/**
 * The wallet's account on a venue; null when it has no address of that family. EVM addresses are
 * compared in lowercase; Solana's are base58, where the case counts, and stay as they are.
 */
export function venueAccount(venue: TradingVenue, wallet: WalletAddresses): string | null {
  switch (venue.accountFamily) {
    case 'eip155':
      return wallet.evmAddress?.toLowerCase() ?? null;
    case 'solana':
      return wallet.solanaAddress;
    case 'arch':
      return wallet.archAddress ?? null;
  }
}

const DEPOSITS: ReadonlyMap<ChainId, Readonly<Partial<Record<VenueNetwork, VenueDepositRoute>>>> = new Map([
  [HYPERLIQUID, HYPERLIQUID_DEPOSITS],
  [PACIFICA, PACIFICA_DEPOSITS],
  [IMPERIAL, IMPERIAL_DEPOSITS],
]);

/**
 * How USDC reaches an account on the venue; undefined where the app has no way to deposit yet, or has
 * several, each at an address of the wallet's own (`ARCH_ROUTES`).
 */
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
