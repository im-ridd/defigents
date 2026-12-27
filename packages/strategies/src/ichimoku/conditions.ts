import type { MarketCandle } from '@defigents/core';
import { daysBefore, medianTraded, type BasketSide } from '../basket/ranking.ts';
import { barOf, type Bar } from '../indicators/bar.ts';
import { bindIndicator, indicatorSeries } from '../indicators/indicator.ts';
import { atr } from '../indicators/volatility.ts';
import { ICHIMOKU_RULES } from './config.ts';

/**
 * Which of the most traded coins meet the five conditions of Ichimoku, judged at a midnight on the days
 * that ended (ADR 0059). Prices are plain numbers here, like in the indicators (ADR 0040): they choose,
 * the orders are filled at the exact prices of the books.
 */

const DAY = 86_400_000;

export type IchimokuSide = BasketSide;

/**
 * For a long, the mirror for a short: the price over the `cloud`; the Tenkan over the Kijun (`cross`);
 * the price over the high of 26 days before (`chikou`); the cloud drawn `ahead` rising; the price over
 * the `kijun`.
 */
export const ICHIMOKU_CONDITIONS = ['cloud', 'cross', 'chikou', 'ahead', 'kijun'] as const;
export type IchimokuCondition = (typeof ICHIMOKU_CONDITIONS)[number];

/** The daily candles read, by coin. */
export type DailyCandles = ReadonlyMap<string, readonly MarketCandle[]>;

/** A coin at a midnight. */
export interface CoinView {
  readonly coin: string;
  /** Whether it is one of the most traded; the others are looked at only because they are held. */
  readonly listed: boolean;
  /** USD traded on the median day. */
  readonly volume: number;
  readonly close: number;
  readonly kijun: number;
  /** The average true range of a day. */
  readonly range: number;
  /** The side with more conditions met, and what it misses. */
  readonly side: IchimokuSide;
  readonly missing: readonly IchimokuCondition[];
  /** Days in a row it has met them all, the last one included: 1 is a new signal. */
  readonly since: number;
}

interface Lines {
  readonly tenkan: readonly number[];
  readonly kijun: readonly number[];
  readonly slow: readonly number[];
}

/** The middle of the highest and the lowest price of the last `days`, at every day; NaN before there are enough. */
function middles(bars: readonly Bar[], days: number): number[] {
  return bars.map((_, i) => {
    if (i < days - 1) return Number.NaN;
    const window = bars.slice(i - days + 1, i + 1);
    return (Math.max(...window.map((b) => b.high)) + Math.min(...window.map((b) => b.low))) / 2;
  });
}

const at = (line: readonly number[], i: number): number => line[i] ?? Number.NaN;
/** The faster edge of the cloud, as it was drawn on a day. */
const fastEdge = ({ tenkan, kijun }: Lines, i: number): number => (at(tenkan, i) + at(kijun, i)) / 2;

/** What a side misses on a day; everything where there is not enough history, as nothing is over a NaN. */
function missingOn(bars: readonly Bar[], lines: Lines, i: number, side: IchimokuSide): IchimokuCondition[] {
  const beyond = (a: number, b: number): boolean => (side === 'long' ? a > b : a < b);
  const close = bars[i]?.close ?? Number.NaN;
  const drawn = i - ICHIMOKU_RULES.shift;
  const before = bars[drawn];
  const met: Readonly<Record<IchimokuCondition, boolean>> = {
    cloud: beyond(close, fastEdge(lines, drawn)) && beyond(close, at(lines.slow, drawn)),
    cross: beyond(at(lines.tenkan, i), at(lines.kijun, i)),
    chikou: before !== undefined && beyond(close, side === 'long' ? before.high : before.low),
    ahead: beyond(fastEdge(lines, i), at(lines.slow, i)),
    kijun: beyond(close, at(lines.kijun, i)),
  };
  return ICHIMOKU_CONDITIONS.filter((c) => !met[c]);
}

const ranges = bindIndicator(atr, { period: ICHIMOKU_RULES.atr });

/** Undefined for a coin that is too new, or that did not trade on the last day. */
function judge(
  candles: readonly MarketCandle[],
  day: number,
): Omit<CoinView, 'coin' | 'listed' | 'volume'> | undefined {
  const bars = candles
    .map(barOf)
    .filter((b) => b.time < day && b.volume > 0)
    .sort((a, b) => a.time - b.time);
  const last = bars.length - 1;
  const [bar, range] = [bars[last], indicatorSeries(ranges, bars)[last]?.value];
  if (bar === undefined || range === undefined || bar.time !== day - DAY) return undefined;
  if (bars.length < ICHIMOKU_RULES.leastDays) return undefined;
  const { tenkan, kijun, slow } = ICHIMOKU_RULES;
  const lines: Lines = { tenkan: middles(bars, tenkan), kijun: middles(bars, kijun), slow: middles(bars, slow) };
  const [long, short] = (['long', 'short'] as const).map((side) => missingOn(bars, lines, last, side));
  const side: IchimokuSide = (long?.length ?? 0) <= (short?.length ?? 0) ? 'long' : 'short';
  const missing = (side === 'long' ? long : short) ?? [];
  let since = 0;
  while (since <= last && missingOn(bars, lines, last - since, side).length === 0) since += 1;
  return { close: bar.close, kijun: at(lines.kijun, last), range, side, missing, since };
}

/** USD traded on the median of the days before the one that is judged. */
const VOLUME_DAYS = Array.from({ length: ICHIMOKU_RULES.volumeDays }, (_, i) => i + 2);

/** The most traded coins at a midnight, and those of `held` that are not among them; the most traded first. */
export function viewCoins(candles: DailyCandles, day: number, held: ReadonlySet<string>): CoinView[] {
  return [...candles]
    .map(([coin, days]) => ({ coin, days, volume: medianTraded(daysBefore(days, day), VOLUME_DAYS) }))
    .sort((a, b) => b.volume - a.volume)
    .flatMap(({ coin, days, volume }, place) => {
      const listed = place < ICHIMOKU_RULES.universe && volume > 0;
      const view = listed || held.has(coin) ? judge(days, day) : undefined;
      return view === undefined ? [] : [{ coin, listed, volume, ...view }];
    });
}
