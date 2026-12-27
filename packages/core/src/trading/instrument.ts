import { decimal, type DecimalString } from '../decimal.ts';
import {
  compareDecimals,
  decimalPlaces,
  isMultipleOf,
  multiplyDecimals,
  roundToSignificant,
  roundToStep,
  significantDigits,
} from '../decimal-math.ts';
import { chainId, type AssetId, type ChainId } from '../ids/caip.ts';
import { VENUE_NAMESPACE } from '../smart-money/model.ts';

/**
 * What a venue trades and how an order must be written there (ADR 0042): the size step, the price
 * rule, the smallest order and the highest leverage. Every order is rounded here before it is signed,
 * so the venue never refuses it for its shape.
 */

const ZERO = decimal('0');

export const PACIFICA: ChainId = chainId(VENUE_NAMESPACE, 'pacifica');
export const IMPERIAL: ChainId = chainId(VENUE_NAMESPACE, 'imperial');
export const ARCH: ChainId = chainId(VENUE_NAMESPACE, 'arch');

export type InstrumentKind = 'perp' | 'spot';

export type OrderSide = 'buy' | 'sell';

/**
 * How prices are written: a fixed tick (Pacifica), or significant figures with a cap on decimals
 * (Hyperliquid: 5 figures and `6 − szDecimals` decimals on perps, whole prices always valid).
 */
export type PriceRule =
  | { readonly kind: 'tick'; readonly tick: DecimalString }
  | { readonly kind: 'significant'; readonly figures: number; readonly maxDecimals: number };

export interface Instrument {
  readonly venue: ChainId;
  /** The market as an asset (`perpAssetId(venue, coin)` for perps). */
  readonly market: AssetId;
  /** The venue's own name of the market (`BTC`, `xyz:TSLA`). */
  readonly symbol: string;
  /** The market's id as the venue's actions write it (Hyperliquid: the asset index, `0` for BTC). */
  readonly venueRef: string;
  readonly kind: InstrumentKind;
  /** Sizes are multiples of this (Hyperliquid: `10^−szDecimals`). */
  readonly lot: DecimalString;
  readonly price: PriceRule;
  /** Smallest order value in the quote currency (USDC). */
  readonly minNotional: DecimalString;
  /** Highest leverage the venue allows on this market (1 on spot). */
  readonly maxLeverage: number;
  /** Why no position is opened here, for the user; absent where one may. Closing always works. */
  readonly closeOnly?: string | undefined;
}

/** Hyperliquid's price rule for a market with `szDecimals` (perps 6 decimals in all, spot 8). */
export function hyperliquidPriceRule(kind: InstrumentKind, sizeDecimals: number): PriceRule {
  const total = kind === 'perp' ? 6 : 8;
  return { kind: 'significant', figures: 5, maxDecimals: Math.max(0, total - sizeDecimals) };
}

/** The lot of a market whose sizes have `sizeDecimals` decimals: 3 → "0.001". */
export function lotOfDecimals(sizeDecimals: number): DecimalString {
  return decimal(sizeDecimals === 0 ? '1' : `0.${'0'.repeat(sizeDecimals - 1)}1`);
}

/** The size rounded down to the lot: an order never grows past what was asked. */
export function roundSize(instrument: Instrument, size: DecimalString): DecimalString {
  return roundToStep(size, instrument.lot, 'down');
}

/**
 * The price rounded to the venue's rule on the side that favours the order: a buy never pays more
 * than asked, a sell never takes less.
 */
export function roundPrice(instrument: Instrument, price: DecimalString, side: OrderSide): DecimalString {
  const rounding = side === 'buy' ? 'down' : 'up';
  const rule = instrument.price;
  if (rule.kind === 'tick') return roundToStep(price, rule.tick, rounding);
  return roundToSignificant(price, rule.figures, rule.maxDecimals, rounding);
}

export function isValidPrice(instrument: Instrument, price: DecimalString): boolean {
  if (compareDecimals(price, ZERO) <= 0) return false;
  const rule = instrument.price;
  if (rule.kind === 'tick') return isMultipleOf(price, rule.tick);
  const places = decimalPlaces(price);
  if (places === 0) return true;
  return places <= rule.maxDecimals && significantDigits(price) <= rule.figures;
}

export function isValidSize(instrument: Instrument, size: DecimalString): boolean {
  return compareDecimals(size, ZERO) > 0 && isMultipleOf(size, instrument.lot);
}

/** Value of an order in the quote currency: size × price, exact. */
export function notionalOf(size: DecimalString, price: DecimalString): DecimalString {
  return multiplyDecimals(size, price);
}
