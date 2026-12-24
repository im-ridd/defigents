import type { DecimalString } from '../decimal.ts';
import type { Provider } from '../portfolio/ports.ts';
import type { MarketScope } from './model.ts';

/**
 * Public prices of the perpetuals of one venue (ADR 0045): what a position held on two venues at
 * once needs to be chosen, simulated and watched. Read only, without an account.
 */

/** A perp open for trading now. */
export interface PerpQuote {
  readonly venue: string;
  /**
   * The coin under Hyperliquid's name; only markets counted in single coins (`BTC`, never `kPEPE`), as the
   * venues count the others each in its own way, unless the reader was made for one venue alone.
   */
  readonly coin: string;
  /** USD, the price positions are valued at. */
  readonly mark: DecimalString;
  /** Funding rate per hour, as a fraction (positive: longs pay shorts). */
  readonly funding: DecimalString;
  /** USD traded over the last 24 hours. */
  readonly volume24h: DecimalString;
  /** How far apart its best prices are, as a fraction; only from venues that say so for every market at once. */
  readonly spread?: DecimalString;
}

/** A price of the book and the coins offered at it. */
export interface PerpBookLevel {
  readonly price: DecimalString;
  readonly size: DecimalString;
}

/** The best prices first on both sides. */
export interface PerpBook {
  readonly bids: readonly PerpBookLevel[];
  readonly asks: readonly PerpBookLevel[];
}

/** The prices a market traded at in a minute; a minute without trades has none. */
export interface PerpMinute {
  /** Epoch milliseconds. */
  readonly start: number;
  readonly low: DecimalString;
  readonly high: DecimalString;
  readonly close: DecimalString;
}

/** What a market traded at lately, the oldest minute first. */
export interface PerpTape {
  /** Since when every trade is in: later than asked where the venue keeps only its last trades. */
  readonly from: number;
  readonly minutes: readonly PerpMinute[];
}

export interface PerpQuoteProvider extends Provider {
  readonly venue: string;
  /** The markets open for trading; one that is closed, delisted or frozen is left out. */
  quotes(scope?: MarketScope): Promise<readonly PerpQuote[]>;
  /** The order book of a coin that `quotes` gives. */
  book(coin: string): Promise<PerpBook>;
  /** The minutes a coin traded in, for `minutes` minutes from `from` (the start of one). */
  tape(coin: string, from: number, minutes: number): Promise<PerpTape>;
}

/** A coin quoted in single units, as every venue here names it: capital letters and digits. */
const PLAIN_COIN = /^[A-Z][A-Z0-9]*$/;

/** Whether a venue's base asset is one of the coins asked for, in the same unit. */
export function inPerpScope(coin: string, scope?: MarketScope): boolean {
  return PLAIN_COIN.test(coin) && (scope === undefined || scope.coins.includes(coin));
}
