import { addDecimals, compareDecimals, divideDecimals, multiplyDecimals } from '../decimal-math.ts';
import { decimal, type DecimalString } from '../decimal.ts';
import type { MarketRegime } from './regime.ts';

/**
 * Market signals (SM-2d): explainable rules on a reading of the market, each with the direction it
 * expects and the figures that triggered it. Recorded once a day each and measured afterwards, so
 * the rules earn trust with results, not with words. Thresholds are a first choice.
 */

export const SIGNAL_KINDS = [
  /** Most of the crowd long: a move down is more likely. */
  'crowd-long',
  /** Most of the crowd short: a move up is more likely. */
  'crowd-short',
  /** The best traders on the other side of a leaning crowd: their side. */
  'smart-vs-crowd',
  /** Longs pay a lot to stay long. */
  'funding-high',
  /** Shorts pay a lot to stay short. */
  'funding-low',
  /** Price and open interest up together: new money long. */
  'new-longs',
  /** Price down and open interest up: new money short. */
  'new-shorts',
  /** Fear & Greed at extreme fear, read on BTC. */
  'extreme-fear',
  /** Fear & Greed at extreme greed, read on BTC. */
  'extreme-greed',
  /** The trend of BTC or ETH. */
  'trend',
  /** US buyers paying more on Coinbase than the rest on Binance, or less (SM-2h). */
  'coinbase-premium',
  /** Options protection against a fall much dearer than bets on a rise (fear: up), or the reverse. */
  'options-skew',
  /** Longs liquidated in a wave over a day: forced selling done, often near a low (SM-2h). */
  'long-liquidations',
  /** Shorts liquidated in a wave over a day: forced buying done, often near a high. */
  'short-liquidations',
] as const;
export type SignalKind = (typeof SIGNAL_KINDS)[number];
export type SignalDirection = 'up' | 'down';

export interface MarketSignal {
  readonly kind: SignalKind;
  /** The coin it is about (a Hyperliquid perp, whose price measures it). */
  readonly subject: string;
  readonly direction: SignalDirection;
  /** The figures that triggered it, by name. */
  readonly facts: Readonly<Record<string, DecimalString>>;
}

/** One coin as the rules read it; null where a figure is missing. */
export interface CoinReading {
  readonly coin: string;
  readonly price: DecimalString | null;
  readonly change24h: DecimalString | null;
  readonly openInterestChange24h: DecimalString | null;
  /** Hyperliquid funding per year, as a fraction. */
  readonly fundingYearly: DecimalString | null;
  /** Share of the crowd's accounts long (Binance top traders, else all accounts), 0 to 1. */
  readonly crowdLongShare: DecimalString | null;
  /** The best traders holding the coin. */
  readonly smart: { readonly longs: number; readonly shorts: number } | null;
  /** Liquidated over the last day on the venues read, null before any is read. */
  readonly liquidations: CoinLiquidations | null;
}

/** USD liquidated over a day on Binance, Bybit and OKX, and their open interest now. */
export interface CoinLiquidations {
  readonly long: DecimalString;
  readonly short: DecimalString;
  /** Null without the open interest of those venues. */
  readonly openInterest: DecimalString | null;
}

/** A figure about a major (BTC, ETH) as a whole. */
export interface MajorFigure {
  readonly coin: string;
  readonly value: DecimalString;
}

export interface MarketReading {
  readonly fearGreed: DecimalString | null;
  readonly regimes: readonly { readonly coin: string; readonly regime: MarketRegime }[];
  /** Coinbase premium of the majors, as a fraction. */
  readonly premiums: readonly MajorFigure[];
  /** 25-delta skew of the majors' options at a month, in points. */
  readonly skews: readonly MajorFigure[];
  readonly coins: readonly CoinReading[];
}

const d = decimal;
export const SIGNAL_THRESHOLDS = {
  crowdLong: d('0.7'),
  crowdShort: d('0.35'),
  smartMinTraders: 3,
  smartAgainstLong: d('0.4'),
  smartAgainstShort: d('0.6'),
  crowdLeans: d('0.6'),
  fundingHigh: d('0.5'),
  fundingLow: d('-0.3'),
  priceMove: d('0.03'),
  openInterestMove: d('0.05'),
  extremeFear: d('20'),
  extremeGreed: d('80'),
  premiumStrong: d('0.001'),
  skewFear: d('8'),
  skewGreed: d('-4'),
  /** Liquidated in a day on one side, as a share of the open interest: a wave. */
  liquidationShare: d('0.01'),
  /** And at least this many times the other side. */
  liquidationLopsided: d('3'),
} as const;
const T = SIGNAL_THRESHOLDS;
const ZERO = d('0');
const ONE = d('1');
const MINUS_ONE = d('-1');
const SHARE_PLACES = 4;
/** Fear & Greed is about the whole market: measured on bitcoin. */
const MARKET_COIN = 'BTC';

function signal(
  kind: SignalKind,
  subject: string,
  direction: SignalDirection,
  facts: Record<string, DecimalString>,
): MarketSignal {
  return { kind, subject, direction, facts };
}

const atLeast = (value: DecimalString, limit: DecimalString): boolean => compareDecimals(value, limit) >= 0;
const atMost = (value: DecimalString, limit: DecimalString): boolean => compareDecimals(value, limit) <= 0;
const abs = (value: DecimalString): DecimalString =>
  compareDecimals(value, ZERO) < 0 ? multiplyDecimals(value, MINUS_ONE) : value;

function crowdSignals(coin: CoinReading): MarketSignal[] {
  const crowd = coin.crowdLongShare;
  if (crowd === null) return [];
  const facts = { crowdLongShare: crowd };
  if (atLeast(crowd, T.crowdLong)) return [signal('crowd-long', coin.coin, 'down', facts)];
  if (atMost(crowd, T.crowdShort)) return [signal('crowd-short', coin.coin, 'up', facts)];
  return [];
}

/** The best traders' share long; undefined with too few of them. */
export function smartLongShare(smart: CoinReading['smart']): DecimalString | undefined {
  if (smart === null || smart.longs + smart.shorts < T.smartMinTraders) return undefined;
  return divideDecimals(d(String(smart.longs)), d(String(smart.longs + smart.shorts)), SHARE_PLACES);
}

function smartSignals(coin: CoinReading): MarketSignal[] {
  const crowd = coin.crowdLongShare;
  const smart = smartLongShare(coin.smart);
  if (crowd === null || smart === undefined) return [];
  const facts = { crowdLongShare: crowd, smartLongShare: smart };
  if (atLeast(crowd, T.crowdLeans) && atMost(smart, T.smartAgainstLong)) {
    return [signal('smart-vs-crowd', coin.coin, 'down', facts)];
  }
  if (
    atMost(crowd, addDecimals(ONE, multiplyDecimals(T.crowdLeans, MINUS_ONE))) &&
    atLeast(smart, T.smartAgainstShort)
  ) {
    return [signal('smart-vs-crowd', coin.coin, 'up', facts)];
  }
  return [];
}

function fundingSignals(coin: CoinReading): MarketSignal[] {
  const funding = coin.fundingYearly;
  if (funding === null) return [];
  if (atLeast(funding, T.fundingHigh)) return [signal('funding-high', coin.coin, 'down', { fundingYearly: funding })];
  if (atMost(funding, T.fundingLow)) return [signal('funding-low', coin.coin, 'up', { fundingYearly: funding })];
  return [];
}

function openInterestSignals(coin: CoinReading): MarketSignal[] {
  const { change24h: price, openInterestChange24h: oi } = coin;
  if (price === null || oi === null) return [];
  if (!atLeast(abs(price), T.priceMove) || !atLeast(oi, T.openInterestMove)) return [];
  const facts = { change24h: price, openInterestChange24h: oi };
  const up = compareDecimals(price, ZERO) > 0;
  return [signal(up ? 'new-longs' : 'new-shorts', coin.coin, up ? 'up' : 'down', facts)];
}

function liquidationSignals(coin: CoinReading): MarketSignal[] {
  const l = coin.liquidations;
  const openInterest = l?.openInterest ?? null;
  if (l === null || openInterest === null) return [];
  const wave = (side: DecimalString, other: DecimalString): DecimalString | undefined => {
    const share = divideDecimals(side, openInterest, SHARE_PLACES);
    const lopsided = atLeast(side, multiplyDecimals(other, T.liquidationLopsided));
    return share !== undefined && lopsided && atLeast(share, T.liquidationShare) ? share : undefined;
  };
  const longShare = wave(l.long, l.short);
  if (longShare !== undefined) {
    return [signal('long-liquidations', coin.coin, 'up', { liquidatedUsd: l.long, openInterestShare: longShare })];
  }
  const shortShare = wave(l.short, l.long);
  if (shortShare !== undefined) {
    return [signal('short-liquidations', coin.coin, 'down', { liquidatedUsd: l.short, openInterestShare: shortShare })];
  }
  return [];
}

function marketSignalsOf(reading: MarketReading): MarketSignal[] {
  const out: MarketSignal[] = [];
  const fear = reading.fearGreed;
  if (fear !== null && atMost(fear, T.extremeFear))
    out.push(signal('extreme-fear', MARKET_COIN, 'up', { fearGreed: fear }));
  if (fear !== null && atLeast(fear, T.extremeGreed)) {
    out.push(signal('extreme-greed', MARKET_COIN, 'down', { fearGreed: fear }));
  }
  for (const { coin, regime } of reading.regimes) {
    if (regime !== 'range') out.push(signal('trend', coin, regime === 'bull' ? 'up' : 'down', {}));
  }
  return [...out, ...flowSignals(reading)];
}

/** What US buyers and the options say about the majors. */
function flowSignals(reading: MarketReading): MarketSignal[] {
  const out: MarketSignal[] = [];
  for (const { coin, value } of reading.premiums) {
    const facts = { premium: value };
    if (atLeast(value, T.premiumStrong)) out.push(signal('coinbase-premium', coin, 'up', facts));
    if (atMost(value, multiplyDecimals(T.premiumStrong, MINUS_ONE))) {
      out.push(signal('coinbase-premium', coin, 'down', facts));
    }
  }
  for (const { coin, value } of reading.skews) {
    const facts = { skew25d: value };
    if (atLeast(value, T.skewFear)) out.push(signal('options-skew', coin, 'up', facts));
    if (atMost(value, T.skewGreed)) out.push(signal('options-skew', coin, 'down', facts));
  }
  return out;
}

/** Every signal active in this reading: the whole market's first, then each coin's. */
export function marketSignals(reading: MarketReading): MarketSignal[] {
  return [
    ...marketSignalsOf(reading),
    ...reading.coins.flatMap((coin) => [
      ...smartSignals(coin),
      ...crowdSignals(coin),
      ...fundingSignals(coin),
      ...openInterestSignals(coin),
      ...liquidationSignals(coin),
    ]),
  ];
}

/** One recorded signal and the coin's price then and after. */
export interface SignalObservation {
  readonly kind: SignalKind;
  readonly direction: SignalDirection;
  readonly price: DecimalString;
  /** Price 1, 3 and 7 days later; null while that day has not come (or without a price then). */
  readonly after: Readonly<Record<SignalHorizon, DecimalString | null>>;
}

export const SIGNAL_HORIZONS = ['1d', '3d', '7d'] as const;
export type SignalHorizon = (typeof SIGNAL_HORIZONS)[number];

export interface HorizonResult {
  /** Observations measured at this horizon. */
  readonly count: number;
  /** Share that moved in the expected direction, 0 to 1; null without any. */
  readonly hitRate: DecimalString | null;
  /** Average return in the expected direction (a fall counts positive for a "down" signal). */
  readonly averageReturn: DecimalString | null;
}

export interface SignalTrackRecord {
  readonly kind: SignalKind;
  readonly observations: number;
  readonly horizons: Readonly<Record<SignalHorizon, HorizonResult>>;
}

const RETURN_PLACES = 6;

/** Return from `price` to `later`, signed so that the expected direction is positive. */
function directedReturn(observation: SignalObservation, later: DecimalString): DecimalString | undefined {
  const ratio = divideDecimals(later, observation.price, RETURN_PLACES);
  if (ratio === undefined) return undefined;
  const change = addDecimals(ratio, MINUS_ONE);
  return observation.direction === 'up' ? change : multiplyDecimals(change, MINUS_ONE);
}

function horizonResult(observations: readonly SignalObservation[], horizon: SignalHorizon): HorizonResult {
  const returns = observations.flatMap((o) => {
    const later = o.after[horizon];
    const r = later === null ? undefined : directedReturn(o, later);
    return r === undefined ? [] : [r];
  });
  if (returns.length === 0) return { count: 0, hitRate: null, averageReturn: null };
  const count = d(String(returns.length));
  const hits = returns.filter((r) => compareDecimals(r, ZERO) > 0).length;
  const total = returns.reduce<DecimalString>((sum, r) => addDecimals(sum, r), ZERO);
  return {
    count: returns.length,
    hitRate: divideDecimals(d(String(hits)), count, SHARE_PLACES) ?? null,
    averageReturn: divideDecimals(total, count, RETURN_PLACES) ?? null,
  };
}

/** How each rule did: per kind, how often it fired and how it went 1, 3 and 7 days later. */
export function signalTrackRecord(observations: readonly SignalObservation[]): SignalTrackRecord[] {
  return SIGNAL_KINDS.flatMap((kind) => {
    const own = observations.filter((o) => o.kind === kind);
    if (own.length === 0) return [];
    const horizons = Object.fromEntries(SIGNAL_HORIZONS.map((h) => [h, horizonResult(own, h)])) as Record<
      SignalHorizon,
      HorizonResult
    >;
    return [{ kind, observations: own.length, horizons }];
  });
}
