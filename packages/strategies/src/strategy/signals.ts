import {
  compareDecimals,
  decimal,
  HYPERLIQUID_VENUE,
  multiplyDecimals,
  negateDecimal,
  perpAssetId,
  subtractDecimals,
  type AssetId,
  type DecimalString,
} from '@defigents/core';

/**
 * Where bots take their signals (ADR 0054): Hyperliquid's candles, the ones their backtests ran on,
 * whatever venue they trade on. A bot on another venue trades that venue's prices, and opens nothing
 * while they are far from the ones it decides on.
 */

export const SIGNAL_VENUE = HYPERLIQUID_VENUE;

/** The market whose candles a bot on `coin` decides on. */
export function signalMarket(coin: string): AssetId {
  return perpAssetId(SIGNAL_VENUE.venue, coin);
}

/** How far the two prices may be for a bot to open: 1%. */
export const MAX_PRICE_GAP_BPS = 100;

/**
 * Why a bot may not open at `price`, the one of the venue it trades on, when it decided on `signal`;
 * null when it may. A price not known now is a reason too.
 */
export function priceGapRefusal(price: DecimalString | null, signal: DecimalString | null): string | null {
  if (price === null || signal === null) return 'the two prices cannot be compared now';
  const difference = subtractDecimals(price, signal);
  const gap = compareDecimals(difference, decimal('0')) < 0 ? negateDecimal(difference) : difference;
  const most = multiplyDecimals(signal, decimal(String(MAX_PRICE_GAP_BPS / 10_000)));
  if (compareDecimals(gap, most) <= 0) return null;
  return `the price is more than ${String(MAX_PRICE_GAP_BPS / 100)}% from ${SIGNAL_VENUE.name}'s, where it decides`;
}
