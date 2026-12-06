import { addDecimals, compareDecimals, divideDecimals, sumDecimals } from '../decimal-math.ts';
import { decimal, type DecimalString } from '../decimal.ts';

/**
 * Market regime (ADR 0034): bull, bear or range from daily closes, the way trend followers read
 * it. The SM-0 research saw that traders' results depend a lot on it: a follower should know it.
 */

export type MarketRegime = 'bull' | 'bear' | 'range';

/** Daily closes needed: the 200-day average. */
export const REGIME_DAYS = 200;
const FAST_DAYS = 50;
const RETURN_DAYS = 30;
const PLACES = 8;
const MINUS_ONE = decimal('-1');

export interface RegimeReading {
  readonly regime: MarketRegime;
  readonly close: DecimalString;
  readonly sma50: DecimalString;
  readonly sma200: DecimalString;
  /** Close over the close 30 days before, minus one. */
  readonly return30d: DecimalString;
  /** Close over the 200-day average, minus one. */
  readonly sma200Distance: DecimalString;
}

function average(values: readonly DecimalString[]): DecimalString {
  return divideDecimals(sumDecimals(values), decimal(String(values.length)), PLACES) ?? decimal('0');
}

function change(now: DecimalString, then: DecimalString): DecimalString {
  const ratio = divideDecimals(now, then, PLACES);
  return ratio === undefined ? decimal('0') : addDecimals(ratio, MINUS_ONE);
}

/**
 * Bull when the close and the 50-day average are both above the 200-day one, bear when both are
 * below, range otherwise. Closes oldest first; undefined with fewer than 200.
 */
export function marketRegime(closes: readonly DecimalString[]): RegimeReading | undefined {
  const close = closes.at(-1);
  const monthAgo = closes.at(-1 - RETURN_DAYS);
  if (closes.length < REGIME_DAYS || close === undefined || monthAgo === undefined) return undefined;
  const sma50 = average(closes.slice(-FAST_DAYS));
  const sma200 = average(closes.slice(-REGIME_DAYS));
  const above = compareDecimals(close, sma200) > 0 && compareDecimals(sma50, sma200) > 0;
  const below = compareDecimals(close, sma200) < 0 && compareDecimals(sma50, sma200) < 0;
  let regime: MarketRegime = 'range';
  if (above) regime = 'bull';
  if (below) regime = 'bear';
  return {
    regime,
    close,
    sma50,
    sma200,
    return30d: change(close, monthAgo),
    sma200Distance: change(close, sma200),
  };
}

/** The regime as stored in the market series: 1 bull, 0 range, -1 bear. */
export function regimeValue(regime: MarketRegime): DecimalString {
  if (regime === 'bull') return decimal('1');
  return decimal(regime === 'bear' ? '-1' : '0');
}
