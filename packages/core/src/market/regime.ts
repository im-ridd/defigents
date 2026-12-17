import { addDecimals, compareDecimals, divideDecimals, subtractDecimals, sumDecimals } from '../decimal-math.ts';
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

const DAY_MS = 86_400_000;

function averageOf(sum: DecimalString, count: number): DecimalString {
  return divideDecimals(sum, decimal(String(count)), PLACES) ?? decimal('0');
}

function change(now: DecimalString, then: DecimalString): DecimalString {
  const ratio = divideDecimals(now, then, PLACES);
  return ratio === undefined ? decimal('0') : addDecimals(ratio, MINUS_ONE);
}

/** The reading from the last close, the close 30 days before, and the sums of the last 50 and 200. */
function readingOf(
  close: DecimalString,
  monthAgo: DecimalString,
  sum50: DecimalString,
  sum200: DecimalString,
): RegimeReading {
  const sma50 = averageOf(sum50, FAST_DAYS);
  const sma200 = averageOf(sum200, REGIME_DAYS);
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

/**
 * Bull when the close and the 50-day average are both above the 200-day one, bear when both are
 * below, range otherwise. Closes oldest first; undefined with fewer than 200.
 */
export function marketRegime(closes: readonly DecimalString[]): RegimeReading | undefined {
  const close = closes.at(-1);
  const monthAgo = closes.at(-1 - RETURN_DAYS);
  if (closes.length < REGIME_DAYS || close === undefined || monthAgo === undefined) return undefined;
  return readingOf(close, monthAgo, sumDecimals(closes.slice(-FAST_DAYS)), sumDecimals(closes.slice(-REGIME_DAYS)));
}

/** A day's close, as the daily candles give it. */
export interface DailyClose {
  /** Start of the day (UTC midnight). */
  readonly start: Date;
  readonly close: DecimalString;
}

/** The regime as it was known at the close of a day. */
export interface RegimePoint {
  /** The end of the day whose close made it: nothing earlier could have known it. */
  readonly at: Date;
  readonly reading: RegimeReading;
}

/**
 * The regime known at the close of each day (Agents 4-4), from the 200th day on: the rule of
 * `marketRegime` over a history, with running sums instead of adding 200 closes every day. Days
 * oldest first, one per day.
 */
export function regimeSeries(days: readonly DailyClose[]): RegimePoint[] {
  const out: RegimePoint[] = [];
  let sum50 = decimal('0');
  let sum200 = decimal('0');
  days.forEach((day, i) => {
    sum50 = addDecimals(sum50, day.close);
    sum200 = addDecimals(sum200, day.close);
    const out50 = days[i - FAST_DAYS];
    const out200 = days[i - REGIME_DAYS];
    if (out50) sum50 = subtractDecimals(sum50, out50.close);
    if (out200) sum200 = subtractDecimals(sum200, out200.close);
    const monthAgo = days[i - RETURN_DAYS];
    if (i + 1 < REGIME_DAYS || monthAgo === undefined) return;
    out.push({
      at: new Date(day.start.getTime() + DAY_MS),
      reading: readingOf(day.close, monthAgo.close, sum50, sum200),
    });
  });
  return out;
}

/**
 * The regime known at `time` (milliseconds): the newest point at or before it, or null before the
 * first. Points oldest first (as `regimeSeries` gives them).
 */
export function regimeAt(points: readonly RegimePoint[], time: number): MarketRegime | null {
  let low = 0;
  let high = points.length - 1;
  let found: RegimePoint | undefined;
  while (low <= high) {
    const middle = Math.floor((low + high) / 2);
    const point = points[middle];
    if (point === undefined) break;
    if (point.at.getTime() <= time) {
      found = point;
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }
  return found?.reading.regime ?? null;
}

/** The regime as stored in the market series: 1 bull, 0 range, -1 bear. */
export function regimeValue(regime: MarketRegime): DecimalString {
  if (regime === 'bull') return decimal('1');
  return decimal(regime === 'bear' ? '-1' : '0');
}
