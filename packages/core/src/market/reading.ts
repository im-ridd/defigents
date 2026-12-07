import { addDecimals, compareDecimals, divideDecimals, multiplyDecimals, sumDecimals } from '../decimal-math.ts';
import { decimal, type DecimalString } from '../decimal.ts';
import { HYPERLIQUID, perpAssetId } from '../smart-money/model.ts';
import { LIQUIDATION_VENUES } from './liquidations.ts';
import { WHOLE_MARKET } from './model.ts';
import type { MarketRegime } from './regime.ts';
import type { CoinLiquidations, CoinReading, MajorFigure, MarketReading } from './signals.ts';

/** A stored market figure, as the database gives it. */
export interface MetricFigure {
  readonly venue: string;
  readonly metric: string;
  readonly subject: string;
  readonly value: string;
}

/** The best traders holding a coin at the last positioning reading. */
export interface CoinSides {
  readonly coin: string;
  readonly longs: number;
  readonly shorts: number;
}

const HOUR_MS = 3_600_000;
/** The windows a reading is made of: the newest figure of each series up to 3 days old, and the
 * figure of a day ago (an hourly series within 3 hours of it). */
export const READING_WINDOWS = {
  freshMs: 72 * HOUR_MS,
  dayMs: 24 * HOUR_MS,
  daySlackMs: 3 * HOUR_MS,
} as const;

const HOURS_PER_YEAR = decimal('8760');
const MINUS_ONE = decimal('-1');
const PLACES = 8;
/** The majors read as a whole: trend, Coinbase premium, options. */
const MAJORS = ['BTC', 'ETH'];
const REGIMES: Readonly<Record<string, MarketRegime>> = { '1': 'bull', '0': 'range', '-1': 'bear' };

/** The figures of one moment, by venue, metric and subject. */
export class FigureIndex {
  readonly #values = new Map<string, DecimalString>();
  readonly figures: readonly MetricFigure[];

  constructor(figures: readonly MetricFigure[]) {
    this.figures = figures;
    for (const f of figures) this.#values.set(`${f.venue}|${f.metric}|${f.subject}`, decimal(f.value));
  }

  get(venue: string, metric: string, subject: string): DecimalString | null {
    return this.#values.get(`${venue}|${metric}|${subject}`) ?? null;
  }
}

/** `now` over `before`, minus one; null without both or from zero. */
export function relativeChange(now: DecimalString | null, before: DecimalString | null): DecimalString | null {
  if (now === null || before === null) return null;
  const ratio = divideDecimals(now, before, PLACES);
  return ratio === undefined ? null : addDecimals(ratio, MINUS_ONE);
}

/** Hourly funding as a yearly fraction. */
export function yearlyFunding(hourly: DecimalString | null): DecimalString | null {
  return hourly === null ? null : multiplyDecimals(hourly, HOURS_PER_YEAR);
}

/** The Hyperliquid coins described now, the most traded first. */
export function describedCoins(now: FigureIndex): string[] {
  return now.figures
    .filter((f) => f.venue === 'hyperliquid' && f.metric === 'volume-24h')
    .toSorted((a, b) => compareDecimals(decimal(b.value), decimal(a.value)) || a.subject.localeCompare(b.subject))
    .map((f) => f.subject);
}

/** The regime of a major, if read. */
export function regimeOf(now: FigureIndex, coin: string): MarketRegime | undefined {
  return REGIMES[now.get('binance', 'regime', coin) ?? ''];
}

/** The crowd's share of accounts long: Binance's top traders first, the wider measures after. */
export function crowdLongShare(now: FigureIndex, coin: string): DecimalString | null {
  return (
    now.get('binance', 'top-trader-long-share', coin) ??
    now.get('binance', 'account-long-share', coin) ??
    now.get('bybit', 'account-long-share', coin)
  );
}

/** The best traders' sides on each coin, from the positioning rows of Hyperliquid perps. */
export function sidesOfCoins(
  coins: readonly string[],
  rows: readonly { asset: string; longs: number; shorts: number }[],
): CoinSides[] {
  const byAsset = new Map(rows.map((r) => [r.asset, r]));
  return coins.flatMap((coin) => {
    const row = byAsset.get(perpAssetId(HYPERLIQUID, coin));
    return row ? [{ coin, longs: row.longs, shorts: row.shorts }] : [];
  });
}

/** The sum of a metric over the venues that have it; null where none has. */
function sumOver(index: FigureIndex, venues: readonly string[], metric: string, coin: string): DecimalString | null {
  const values = venues.flatMap((venue) => index.get(venue, metric, coin) ?? []);
  return values.length === 0 ? null : sumDecimals(values);
}

/**
 * A coin's liquidations over a day (`sums`: the totals of the last 24 hours per venue) against the
 * open interest of the same venues now; null before any is read.
 */
export function coinLiquidations(sums: FigureIndex, now: FigureIndex, coin: string): CoinLiquidations | null {
  const long = sumOver(sums, LIQUIDATION_VENUES, 'liquidations-long', coin);
  const short = sumOver(sums, LIQUIDATION_VENUES, 'liquidations-short', coin);
  if (long === null && short === null) return null;
  return {
    long: long ?? decimal('0'),
    short: short ?? decimal('0'),
    openInterest: sumOver(now, LIQUIDATION_VENUES, 'open-interest', coin),
  };
}

/**
 * The market as the signal rules read it (SM-2d), from the stored figures of now and of a day ago
 * and the best traders' sides: the same reading for the worker that records the signals and for
 * the API that shows them. `liquidations` holds the totals of the last 24 hours (SM-2h).
 */
export function marketReading(
  now: FigureIndex,
  dayAgo: FigureIndex,
  sides: readonly CoinSides[],
  liquidations: FigureIndex = new FigureIndex([]),
): MarketReading {
  const smart = new Map(sides.map((s) => [s.coin, s]));
  const coins = describedCoins(now).map((coin): CoinReading => ({
    coin,
    price: now.get('hyperliquid', 'price', coin),
    change24h: now.get('hyperliquid', 'price-change-24h', coin),
    openInterestChange24h: relativeChange(
      now.get('hyperliquid', 'open-interest', coin),
      dayAgo.get('hyperliquid', 'open-interest', coin),
    ),
    fundingYearly: yearlyFunding(now.get('hyperliquid', 'funding', coin)),
    crowdLongShare: crowdLongShare(now, coin),
    smart: smart.get(coin) ?? null,
    liquidations: coinLiquidations(liquidations, now, coin),
  }));
  const regimes = MAJORS.flatMap((coin) => {
    const regime = regimeOf(now, coin);
    return regime === undefined ? [] : [{ coin, regime }];
  });
  const majorFigures = (venue: string, metric: string): MajorFigure[] =>
    MAJORS.flatMap((coin) => {
      const value = now.get(venue, metric, coin);
      return value === null ? [] : [{ coin, value }];
    });
  return {
    fearGreed: now.get('alternative.me', 'fear-greed', WHOLE_MARKET),
    regimes,
    premiums: majorFigures('coinbase', 'coinbase-premium'),
    skews: majorFigures('deribit', 'skew-25d'),
    coins,
  };
}
