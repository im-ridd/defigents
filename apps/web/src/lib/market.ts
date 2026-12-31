import type {
  FedView,
  DominanceView,
  LiquidationSidesView,
  MarketCoinView,
  MarketSignalKind,
  MarketSignalView,
  RegimeView,
} from '@defigents/api-contract';
import { formatDay } from './format.ts';
import { percentFormat } from './pnl.ts';

/** Display words of the market tab (ADR 0034). Display only: the figures come exact from the API. */

/** alternative.me's own bands of the Fear & Greed Index. */
export function fearGreedLabel(value: string): string {
  const n = Number(value);
  if (n < 25) return 'Extreme fear';
  if (n < 45) return 'Fear';
  if (n <= 55) return 'Neutral';
  if (n <= 75) return 'Greed';
  return 'Extreme greed';
}

/** Red in fear, green in greed. */
export function fearGreedTone(value: string): string {
  const n = Number(value);
  if (n < 45) return 'text-loss';
  return n > 55 ? 'text-gain' : 'text-ink';
}

export const REGIME_WORDS: Readonly<Record<RegimeView['regime'], { label: string; tone: string }>> = {
  bull: { label: 'Uptrend', tone: 'text-gain' },
  bear: { label: 'Downtrend', tone: 'text-loss' },
  range: { label: 'Sideways', tone: 'text-ink' },
};

/** "37% below its 200-day average". */
export function averageText(distance: string): string {
  const n = Number(distance) * 100;
  const size = percentFormat(0).format(Math.abs(n));
  return `${size}% ${n < 0 ? 'below' : 'above'} its 200-day average`;
}

/** How each venue is named. */
const VENUE_NAMES: Readonly<Record<string, string>> = {
  hyperliquid: 'Hyperliquid',
  binance: 'Binance',
  bybit: 'Bybit',
  okx: 'OKX',
  bitget: 'Bitget',
  gate: 'Gate',
  aster: 'Aster',
  dydx: 'dYdX',
  lighter: 'Lighter',
  pacifica: 'Pacifica',
  extended: 'Extended',
  arch: 'Arch',
  imperial: 'Imperial',
};

export function venueName(venue: string): string {
  return VENUE_NAMES[venue] ?? venue;
}

/** What longs pay a year on a venue (a fraction), null where the coin is not listed. */
export const fundingOn = (coin: Pick<MarketCoinView, 'funding'> | null, venue: string): string | null =>
  coin?.funding.find((f) => f.venue === venue)?.yearly ?? null;

/**
 * The widest funding gap between two venues (the list comes highest first): a short where funding
 * is highest is paid the most, a long where it is lowest pays the least. Undefined with fewer than
 * two venues.
 */
export function fundingGap(
  funding: MarketCoinView['funding'],
): { high: string; low: string; yearly: number } | undefined {
  const high = funding[0];
  const low = funding.at(-1);
  if (funding.length < 2 || !high || !low) return undefined;
  return { high: high.venue, low: low.venue, yearly: Number(high.yearly) - Number(low.yearly) };
}

/** A venue's part of the total open interest, 0 to 100. */
export function openInterestPart(usd: string, total: string): number {
  const all = Number(total);
  return all > 0 ? (Number(usd) / all) * 100 : 0;
}

/** A share of accounts long, as the share bar shows it: 0 to 100. */
export function sharePercent(share: string): number {
  return Math.min(100, Math.max(0, Number(share) * 100));
}

/** Fewer best traders than this on a coin say nothing about it. */
const SMART_MIN_TRADERS = 3;
const LEANS = 0.6;
const AGREE = 0.15;

/** The crowd's share of accounts long: Binance's top traders first, the widest measure after. */
export function crowdLongShare(coin: Pick<MarketCoinView, 'crowd'>): string | null {
  const crowd = coin.crowd;
  return crowd?.topTraders ?? crowd?.binanceAccounts ?? crowd?.bybitAccounts ?? null;
}

function crowdShare(coin: Pick<MarketCoinView, 'crowd'>): number | undefined {
  const share = crowdLongShare(coin);
  return share === null ? undefined : Number(share);
}

/**
 * One sentence comparing the best traders with the crowd on a coin, or nothing when one of the
 * two is missing. The point of the market tab: where the best traders disagree with the crowd.
 */
export function crowdVerdict(
  coin: Pick<MarketCoinView, 'crowd' | 'smartMoney'>,
): { text: string; tone: 'warn' | 'neutral' } | undefined {
  const crowd = crowdShare(coin);
  const smart = coin.smartMoney;
  if (crowd === undefined || !smart || smart.longs + smart.shorts < SMART_MIN_TRADERS) return undefined;
  const best = Number(smart.longShare);
  if (crowd >= LEANS && best <= 1 - LEANS) return { text: 'The crowd is long, the best traders short', tone: 'warn' };
  if (crowd <= 1 - LEANS && best >= LEANS) return { text: 'The crowd is short, the best traders long', tone: 'warn' };
  if (Math.abs(best - crowd) < AGREE) return { text: 'The best traders and the crowd agree', tone: 'neutral' };
  return {
    text:
      best > crowd ? 'The best traders are more long than the crowd' : 'The best traders are more short than the crowd',
    tone: 'neutral',
  };
}

const percentOf = (fraction: string | undefined, places = 0): string =>
  fraction === undefined ? '?' : `${percentFormat(places).format(Number(fraction) * 100)}%`;

const signedPercentOf = (fraction: string | undefined): string => {
  if (fraction === undefined) return '?';
  const n = Number(fraction) * 100;
  const size = percentFormat(0).format(Math.abs(n));
  return `${n < 0 ? '−' : '+'}${size}%`;
};

/** The short name of each rule, as the track record lists them. */
export const RULE_NAMES: Readonly<Record<MarketSignalKind, string>> = {
  'crowd-long': 'Crowd long',
  'crowd-short': 'Crowd short',
  'smart-vs-crowd': 'Best traders vs crowd',
  'funding-high': 'Funding very high',
  'funding-low': 'Funding very low',
  'new-longs': 'New longs',
  'new-shorts': 'New shorts',
  'extreme-fear': 'Extreme fear',
  'extreme-greed': 'Extreme greed',
  trend: 'Trend',
  'coinbase-premium': 'Coinbase premium',
  'options-skew': 'Options skew',
  'long-liquidations': 'Longs liquidated',
  'short-liquidations': 'Shorts liquidated',
};

const usdCompact = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  notation: 'compact',
  maximumFractionDigits: 1,
});

/** Liquidated in a day, as the signal tells it: "$12.4M, 1.8% of open interest". */
const liquidatedText = (facts: MarketSignalView['facts']): string =>
  `${facts.liquidatedUsd === undefined ? '?' : usdCompact.format(Number(facts.liquidatedUsd))}, ${percentOf(facts.openInterestShare, 1)} of open interest`;

/** One signal in words: what fires, on which figures. */
export function signalText(signal: MarketSignalView): string {
  const f = signal.facts;
  const { coin } = signal;
  switch (signal.kind) {
    case 'crowd-long':
      return `${coin}: ${percentOf(f.crowdLongShare)} of the crowd is long`;
    case 'crowd-short':
      return `${coin}: only ${percentOf(f.crowdLongShare)} of the crowd is long`;
    case 'smart-vs-crowd':
      return signal.direction === 'down'
        ? `${coin}: the best traders lean short (${percentOf(f.smartLongShare)} long), the crowd long (${percentOf(f.crowdLongShare)})`
        : `${coin}: the best traders lean long (${percentOf(f.smartLongShare)}), the crowd short (${percentOf(f.crowdLongShare)} long)`;
    case 'funding-high':
      return `${coin}: longs pay ${percentOf(f.fundingYearly)} a year to stay long`;
    case 'funding-low':
      return `${coin}: shorts pay ${percentOf(f.fundingYearly?.replace('-', ''))} a year to stay short`;
    case 'new-longs':
      return `${coin}: price ${signedPercentOf(f.change24h)} with open interest ${signedPercentOf(f.openInterestChange24h)}: new money going long`;
    case 'new-shorts':
      return `${coin}: price ${signedPercentOf(f.change24h)} with open interest ${signedPercentOf(f.openInterestChange24h)}: new money going short`;
    case 'extreme-fear':
      return `Extreme fear (${f.fearGreed ?? '?'}): often near a low, never a timing tool`;
    case 'extreme-greed':
      return `Extreme greed (${f.fearGreed ?? '?'}): often near a high`;
    case 'trend':
      return `${coin} is in ${signal.direction === 'up' ? 'an uptrend' : 'a downtrend'}`;
    case 'coinbase-premium':
      return signal.direction === 'up'
        ? `${coin}: ${premiumText(f.premium)} on Coinbase, US buyers pressing`
        : `${coin}: ${premiumText(f.premium)} on Coinbase, US buyers stepping back`;
    case 'options-skew':
      return signal.direction === 'up'
        ? `${coin}: options price a fall well above a rise (skew ${skewText(f.skew25d)}): fear, often near a low`
        : `${coin}: options price a rise above a fall (skew ${skewText(f.skew25d)}): greed`;
    case 'long-liquidations':
      return `${coin}: longs liquidated in a day (${liquidatedText(f)}): forced selling, often near a low`;
    case 'short-liquidations':
      return `${coin}: shorts liquidated in a day (${liquidatedText(f)}): forced buying, often near a high`;
  }
}

/** The longs' part of the liquidations, in percent (0 to 100); null without any. */
export function longLiquidatedPercent(sides: LiquidationSidesView): number | null {
  const long = Number(sides.longUsd);
  const total = long + Number(sides.shortUsd);
  return total > 0 ? Math.round((long / total) * 100) : null;
}

/** A Coinbase premium (a fraction) in percent with two places: "+0.12%". */
export function premiumText(fraction: string | undefined): string {
  if (fraction === undefined) return '?';
  const n = Number(fraction) * 100;
  return `${n < 0 ? '−' : '+'}${percentFormat(2).format(Math.abs(n))}%`;
}

/** A 25-delta skew in volatility points: "+15.7 pts". */
export function skewText(points: string | undefined): string {
  if (points === undefined) return '?';
  const n = Number(points);
  return `${n < 0 ? '−' : '+'}${percentFormat(1).format(Math.abs(n))} pts`;
}

/** A share of the market (a fraction) in percent with one place: "54.3%". */
export function dominanceText(share: string): string {
  return `${percentFormat(1).format(Number(share) * 100)}%`;
}

/** How much a share of the market moved, in percentage points: "+0.4 pts". */
export function pointsText(now: string, before: string): string {
  const n = Math.round((Number(now) - Number(before)) * 1000) / 10;
  if (n === 0) return '0.0 pts';
  return `${n < 0 ? '−' : '+'}${percentFormat(1).format(Math.abs(n))} pts`;
}

/** The longest move there is to tell: over a week, else over a day; null on the first day. */
export function dominanceMove(view: DominanceView): string | null {
  if (view.weekAgo !== null) return `${pointsText(view.value, view.weekAgo)} in 7d`;
  if (view.dayAgo !== null) return `${pointsText(view.value, view.dayAgo)} in 24h`;
  return null;
}

/** The Coinbase premium that counts as US buying or selling: the signal's threshold (0.1%). */
const PREMIUM_STRONG = 0.001;

/** What US buyers do, from the Coinbase premium. */
export function premiumWord(fraction: string): { label: string; tone: string } {
  const n = Number(fraction);
  if (n >= PREMIUM_STRONG) return { label: 'US buying', tone: 'text-gain' };
  if (n <= -PREMIUM_STRONG) return { label: 'US selling', tone: 'text-loss' };
  return { label: 'Neutral', tone: 'text-sub' };
}

/** The skews the signal reads as fear and greed, in points. */
const SKEW_FEAR = 8;
const SKEW_GREED = -4;

/** The options' mood, from the month's 25-delta skew. */
export function skewWord(points: string): { label: string; tone: string } {
  const n = Number(points);
  if (n >= SKEW_FEAR) return { label: 'Fearful', tone: 'text-loss' };
  if (n <= SKEW_GREED) return { label: 'Greedy', tone: 'text-gain' };
  return { label: 'Balanced', tone: 'text-sub' };
}

/** Options imply big swings from this yearly volatility up (bitcoin's DVOL, in percent). */
const BIG_SWINGS = 60;

/** What the options market expects, in two words. */
export function volatilityWord(value: string): string {
  return Number(value) >= BIG_SWINGS ? 'Big swings' : 'Calm';
}

/** Which way a set of signals points: more up than down, the reverse, or as many each way. */
export type SignalLean = 'up' | 'down' | 'mixed';

export interface SignalGroup {
  readonly coin: string;
  readonly signals: readonly MarketSignalView[];
  readonly lean: SignalLean;
}

/** Signals pointing up minus those pointing down. */
function balanceOf(signals: readonly MarketSignalView[]): number {
  return signals.reduce((sum, s) => sum + (s.direction === 'up' ? 1 : -1), 0);
}

export function signalLean(signals: readonly MarketSignalView[]): SignalLean | undefined {
  if (signals.length === 0) return undefined;
  const balance = balanceOf(signals);
  if (balance === 0) return 'mixed';
  return balance > 0 ? 'up' : 'down';
}

/**
 * The signals coin by coin, the clearest first: the most signals agreeing on one direction, then
 * the most signals; ties keep the API's order (the whole market first, then by volume).
 */
export function signalGroups(signals: readonly MarketSignalView[]): SignalGroup[] {
  const byCoin = new Map<string, MarketSignalView[]>();
  for (const s of signals) byCoin.set(s.coin, [...(byCoin.get(s.coin) ?? []), s]);
  const groups = [...byCoin].map(([coin, list]) => ({ coin, signals: list, lean: signalLean(list) ?? 'mixed' }));
  return groups.toSorted(
    (a, b) => Math.abs(balanceOf(b.signals)) - Math.abs(balanceOf(a.signals)) || b.signals.length - a.signals.length,
  );
}

/** "Dec 9": the meeting is a day, read at noon UTC so no time zone moves it. */
export const meetingDay = ({ meeting }: Pick<FedView, 'meeting'>): string => formatDay(`${meeting}T12:00:00Z`);
