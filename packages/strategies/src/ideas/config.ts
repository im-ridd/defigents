import type { Timeframe } from '../definition/timeframe.ts';

/**
 * Trade ideas (Agents 14, ADR 0064): entries the app suggests and a person decides on. Each signal keeps
 * the rules it was measured with, and every idea is followed to its end, taken or not.
 */

export const IDEA_SIGNALS = ['range-break', 'breakout', 'nearest-level'] as const;
export type IdeaSignal = (typeof IDEA_SIGNALS)[number];

/** What a signal made on past prices, one idea at a time on a coin: the comparison of ADR 0064 with the research. */
export interface IdeaPast {
  readonly cases: number;
  /** Share of the ideas in profit after costs. */
  readonly won: number;
  /** Mean result, in units of what was risked. */
  readonly average: number;
}

/** Whose candles a signal reads: those of its research. */
export type IdeaSource = 'binance' | 'hyperliquid';

export interface IdeaSignalRules {
  readonly name: string;
  readonly past: IdeaPast;
  readonly timeframe: Timeframe;
  readonly source: IdeaSource;
  /** Closed candles read at each look: enough for every average and turning point to settle. */
  readonly candles: number;
  readonly coins: readonly string[];
  /** The strategy of the catalog whose entries and exits it follows; the range break has rules of its own. */
  readonly strategy?: string;
}

/**
 * The coins of the range break, under their Hyperliquid names: the ten it was found on, then the twenty most
 * traded there on 2026-12-29 among those it was checked on (docs/research/25-figure-del-grafico.md).
 */
const RANGE_COINS = [
  ...['BTC', 'ETH', 'SOL', 'XRP', 'BNB', 'DOGE', 'ADA', 'AVAX', 'LINK', 'LTC'],
  ...['ZEC', 'HYPE', 'PUMP', 'VVV', 'NEAR', 'ONDO', 'UNI', 'STRK', 'ENA', 'WLD'],
  ...['TAO', 'AAVE', 'kPEPE', 'FARTCOIN', 'SUI', 'CRV', 'MORPHO', 'ZRO', 'TRUMP', 'ICP'],
] as const;

const MAJORS = ['BTC', 'ETH', 'SOL'] as const;

export const IDEA_RULES: Readonly<Record<IdeaSignal, IdeaSignalRules>> = {
  'range-break': {
    name: 'Out of a sideways range',
    past: { cases: 1193, won: 0.49, average: 0.18 },
    timeframe: '4h',
    source: 'binance',
    candles: 999,
    coins: RANGE_COINS,
  },
  breakout: {
    name: 'Past the 3-day high or low',
    past: { cases: 917, won: 0.31, average: 0.4 },
    timeframe: '1h',
    source: 'hyperliquid',
    candles: 2000,
    coins: MAJORS,
    strategy: 'breakout-calm',
  },
  'nearest-level': {
    name: 'Past the nearest level',
    past: { cases: 1859, won: 0.28, average: 0.23 },
    timeframe: '1h',
    source: 'hyperliquid',
    candles: 2000,
    coins: MAJORS,
    strategy: 'support-resistance-calm',
  },
};

/** What going in and out costs, as a share of the price: the figures of the research. */
const ROUND_TRIP = { BTC: 0.0013, ETH: 0.0013 } as const satisfies Record<string, number>;
const OTHER_ROUND_TRIP = 0.0017;

export const roundTripCost = (coin: string): number =>
  coin === 'BTC' || coin === 'ETH' ? ROUND_TRIP[coin] : OTHER_ROUND_TRIP;
