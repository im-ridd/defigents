import { decimalFromNumber, type DecimalString } from '../decimal.ts';

/**
 * What the options say (SM-2h): how many puts are open against calls, and how much dearer the
 * protection against a fall is than a bet on a rise (the 25-delta skew at about a month). Read from
 * the options' mark implied volatility with Black-Scholes deltas; indicators, not amounts, so in
 * floating point and rounded.
 */

export interface OptionQuote {
  /** When it expires, in epoch milliseconds. */
  readonly expiryMs: number;
  readonly strike: number;
  readonly kind: 'call' | 'put';
  /** Mark implied volatility, in percent (60 = 60%). */
  readonly markIv: number;
  /** The price of the underlying for this expiry. */
  readonly underlying: number;
  /** Contracts open, in coins. */
  readonly openInterest: number;
}

export interface OptionsGauges {
  /** Puts open over calls open; null without calls. */
  readonly putCallRatio: DecimalString | null;
  /** 25-delta put IV minus 25-delta call IV, in points; null without an expiry near a month. */
  readonly skew25d: DecimalString | null;
}

const DAY_MS = 86_400_000;
const YEAR_DAYS = 365;
/** The skew is read on the expiry closest to a month, at least a week away. */
const TARGET_DAYS = 30;
const MIN_DAYS = 7;
const MAX_DAYS = 60;
const DELTA = 0.25;

/** The standard normal distribution function (Abramowitz and Stegun 7.1.26, error under 1e-7). */
export function normalCdf(x: number): number {
  const t = 1 / (1 + (0.3275911 * Math.abs(x)) / Math.SQRT2);
  const poly = t * (0.254829592 + t * (-0.284496736 + t * (1.421413741 + t * (-1.453152027 + t * 1.061405429))));
  const erf = 1 - poly * Math.exp(-(x * x) / 2);
  return x >= 0 ? (1 + erf) / 2 : (1 - erf) / 2;
}

/** Black-Scholes delta without rates: a call's is between 0 and 1, a put's between -1 and 0. */
export function optionDelta(option: OptionQuote, nowMs: number): number | undefined {
  const years = (option.expiryMs - nowMs) / DAY_MS / YEAR_DAYS;
  const sigma = option.markIv / 100;
  if (years <= 0 || sigma <= 0 || option.strike <= 0 || option.underlying <= 0) return undefined;
  const d1 = (Math.log(option.underlying / option.strike) + (sigma * sigma * years) / 2) / (sigma * Math.sqrt(years));
  const call = normalCdf(d1);
  return option.kind === 'call' ? call : call - 1;
}

const rounded = (value: number, places: number): DecimalString => {
  const unit = 10 ** places;
  return decimalFromNumber(Math.round(value * unit) / unit);
};

function putCallRatio(options: readonly OptionQuote[]): DecimalString | null {
  const open = (kind: OptionQuote['kind']): number =>
    options.filter((o) => o.kind === kind).reduce((sum, o) => sum + o.openInterest, 0);
  const calls = open('call');
  return calls > 0 ? rounded(open('put') / calls, 4) : null;
}

/** The expiry closest to a month among those a week to two months away. */
function monthExpiry(options: readonly OptionQuote[], nowMs: number): number | undefined {
  const days = (expiry: number): number => (expiry - nowMs) / DAY_MS;
  const expiries = [...new Set(options.map((o) => o.expiryMs))].filter(
    (e) => days(e) >= MIN_DAYS && days(e) <= MAX_DAYS,
  );
  return expiries.toSorted((a, b) => Math.abs(days(a) - TARGET_DAYS) - Math.abs(days(b) - TARGET_DAYS))[0];
}

/** The option of one kind whose delta is closest to the target. */
function nearestDelta(
  options: readonly OptionQuote[],
  kind: OptionQuote['kind'],
  target: number,
  nowMs: number,
): OptionQuote | undefined {
  let best: { option: OptionQuote; distance: number } | undefined;
  for (const option of options) {
    const delta = option.kind === kind ? optionDelta(option, nowMs) : undefined;
    if (delta === undefined) continue;
    const distance = Math.abs(delta - target);
    if (best === undefined || distance < best.distance) best = { option, distance };
  }
  return best?.option;
}

function skew25d(options: readonly OptionQuote[], nowMs: number): DecimalString | null {
  const expiry = monthExpiry(options, nowMs);
  if (expiry === undefined) return null;
  const month = options.filter((o) => o.expiryMs === expiry);
  const put = nearestDelta(month, 'put', -DELTA, nowMs);
  const call = nearestDelta(month, 'call', DELTA, nowMs);
  return put && call ? rounded(put.markIv - call.markIv, 2) : null;
}

/** The put/call ratio and the month's 25-delta skew of one coin's options. */
export function optionsGauges(options: readonly OptionQuote[], nowMs: number): OptionsGauges {
  return { putCallRatio: putCallRatio(options), skew25d: skew25d(options, nowMs) };
}
