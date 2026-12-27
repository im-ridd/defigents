import { compareDecimals, sumDecimals, type DecimalString, type FundingRate, type MarketCandle } from '@defigents/core';
import { BASKET_RULES } from './config.ts';

/**
 * Which coins a basket holds, judged on a Monday with what was known at its midnight (ADR 0048). Volumes,
 * volatilities and weights are plain numbers, like the indicators (ADR 0040): they choose, they never
 * become amounts. The funding is summed exactly: many coins pay the same, and a tie has to be a tie.
 */

const HOUR = 3_600_000;
const DAY = 86_400_000;
const SIGNAL_HOURS = BASKET_RULES.signalDays * 24;
/** Binance settles at least this often: a longer silence is a market that closed. */
const LONGEST_SETTLEMENT = 8;

export type BasketSide = 'long' | 'short';

/** What the candles of a coin say of it on a Monday. */
export interface CoinProfile {
  readonly coin: string;
  /** USD traded on the median day. */
  readonly volume: number;
  /** Standard deviation of the daily returns, as a fraction. */
  readonly volatility: number;
}

export interface ScoredCoin extends CoinProfile {
  /** What a long paid on Binance in the last seven days, as a fraction. */
  readonly funding: DecimalString;
}

export interface RankedCoin extends ScoredCoin {
  /** The side it is held on; null in the middle of the ranking. */
  readonly side: BasketSide | null;
  /** Share of the money it gets; zero in the middle. */
  readonly weight: number;
}

/** The candles a review needs: the first and the last day, both included. */
export const candleDays = (monday: number): { readonly from: Date; readonly to: Date } => ({
  // A month more than the age asked: a day without trades has no candle.
  from: new Date(monday - (BASKET_RULES.minAgeDays + BASKET_RULES.lookbackDays) * DAY),
  to: new Date(monday - DAY),
});

/** The hours of funding a review needs, both included. */
export const signalHours = (monday: number): { readonly from: Date; readonly to: Date } => ({
  from: new Date(monday - SIGNAL_HOURS * HOUR),
  to: new Date(monday - HOUR),
});

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const half = Math.floor(sorted.length / 2);
  const upper = sorted[half] ?? 0;
  return sorted.length % 2 === 1 ? upper : ((sorted[half - 1] ?? 0) + upper) / 2;
}

function deviation(values: readonly number[]): number {
  const mean = values.reduce((sum, v) => sum + v, 0) / values.length;
  return Math.sqrt(values.reduce((sum, v) => sum + (v - mean) ** 2, 0) / (values.length - 1));
}

/** USD traded in a day, at the mean of its prices. */
const tradedIn = ({ open, high, low, close, volume }: MarketCandle): number =>
  (Number(volume) * (Number(open) + Number(high) + Number(low) + Number(close))) / 4;

/** The candles by how many days before `day` they began: 1 is the day before. */
export const daysBefore = (candles: readonly MarketCandle[], day: number): ReadonlyMap<number, MarketCandle> =>
  new Map(candles.map((c) => [Math.round((day - c.start.getTime()) / DAY), c]));

/** USD traded on the median of some days, given by how long ago they were; a day without a candle traded nothing. */
export const medianTraded = (days: ReadonlyMap<number, MarketCandle>, agos: readonly number[]): number =>
  median(
    agos.map((ago) => {
      const candle = days.get(ago);
      return candle === undefined ? 0 : tradedIn(candle);
    }),
  );

/** Undefined when the coin does not qualify: too new, too little traded, or without enough history. */
export function profileOf(coin: string, candles: readonly MarketCandle[], monday: number): CoinProfile | undefined {
  const days = daysBefore(candles, monday);
  const { lookbackDays, minAgeDays, minReturns, minVolume, minVolatility } = BASKET_RULES;
  const last = days.get(1);
  if (last === undefined || Number(last.volume) === 0 || Math.max(...days.keys()) < minAgeDays) return undefined;
  const lookback = Array.from({ length: lookbackDays }, (_, i) => lookbackDays - i);
  const volume = medianTraded(days, lookback);
  const returns = lookback.flatMap((ago) => {
    const [close, before] = [days.get(ago)?.close, days.get(ago + 1)?.close];
    return close === undefined || before === undefined ? [] : [Number(close) / Number(before) - 1];
  });
  if (volume < minVolume || returns.length < minReturns) return undefined;
  const volatility = deviation(returns);
  return volatility < minVolatility ? undefined : { coin, volume, volatility };
}

/** The most traded first: the order the coins enter the ranking in. */
export const byVolume = (a: CoinProfile, b: CoinProfile): number => b.volume - a.volume;

export interface FundingSignal {
  /** Undefined when Binance has no such market, or did not have it for all the seven days. */
  readonly funding: DecimalString | undefined;
  /** Only its last settlement is missing, and will come. */
  readonly late: boolean;
}

/** What a long paid on Binance in the seven days before a Monday. */
export function signalOf(rates: readonly FundingRate[], monday: number): FundingSignal {
  const { from, to } = signalHours(monday);
  const known = rates.filter((r) => r.at >= from && r.at <= to);
  const [first, last] = [known[0], known.at(-1)];
  const missing = SIGNAL_HOURS - known.length;
  if (missing === 0) return { funding: sumDecimals(known.map((r) => r.rate)), late: false };
  if (first === undefined || last === undefined || first.at > from) return { funding: undefined, late: false };
  return { funding: undefined, late: missing <= LONGEST_SETTLEMENT && last.at < to };
}

/**
 * The coins from the lowest funding to the highest: the first third is held long, the last third short,
 * each coin for less money the more its price moves. `coins` come by volume, which decides between equals.
 */
export function rankCoins(coins: readonly ScoredCoin[]): RankedCoin[] {
  const ranked = [...coins].sort((a, b) => compareDecimals(a.funding, b.funding));
  const count = Math.floor(ranked.length / BASKET_RULES.part);
  const sideAt = (i: number): BasketSide | null => {
    if (i < count) return 'long';
    return i >= ranked.length - count ? 'short' : null;
  };
  const steadiness = ({ volatility }: CoinProfile): number => 1 / volatility;
  const whole = (side: BasketSide): number =>
    ranked.reduce((sum, coin, i) => (sideAt(i) === side ? sum + steadiness(coin) : sum), 0);
  const sums = { long: whole('long'), short: whole('short') };
  return ranked.map((coin, i) => {
    const side = sideAt(i);
    const weight = side === null ? 0 : (BASKET_RULES.perSide * steadiness(coin)) / sums[side];
    return { ...coin, side, weight };
  });
}
