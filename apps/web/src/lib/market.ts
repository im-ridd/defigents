import { formatDay } from './format.ts';
import type {
  MarketCoinView,
  MarketResponse,
  MarketSignalKind,
  MarketSignalView,
  RegimeView,
} from '@defigents/api-contract';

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
  if (n < 45) return 'text-red-300';
  return n > 55 ? 'text-emerald-300' : 'text-zinc-100';
}

export const REGIME_WORDS: Readonly<Record<RegimeView['regime'], { label: string; tone: string }>> = {
  bull: { label: 'Uptrend', tone: 'text-emerald-300' },
  bear: { label: 'Downtrend', tone: 'text-red-300' },
  range: { label: 'Sideways', tone: 'text-zinc-100' },
};

/** "37% below its 200-day average". */
export function averageText(distance: string): string {
  const n = Number(distance) * 100;
  const size = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 }).format(Math.abs(n));
  return `${size}% ${n < 0 ? 'below' : 'above'} its 200-day average`;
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
function crowdShare(coin: Pick<MarketCoinView, 'crowd'>): number | undefined {
  const crowd = coin.crowd;
  const share = crowd?.topTraders ?? crowd?.binanceAccounts ?? crowd?.bybitAccounts ?? null;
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
  fraction === undefined
    ? '?'
    : `${new Intl.NumberFormat('en-US', { maximumFractionDigits: places }).format(Number(fraction) * 100)}%`;

const signedPercentOf = (fraction: string | undefined): string => {
  if (fraction === undefined) return '?';
  const n = Number(fraction) * 100;
  const size = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 }).format(Math.abs(n));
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
};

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
  }
}

type BriefData = Pick<MarketResponse, 'regimes' | 'fearGreed' | 'stablecoins' | 'volatility' | 'fed'>;

const regimeWords = (r: RegimeView): string => `${r.coin} ${REGIME_WORDS[r.regime].label.toLowerCase()}`;

function trendLine(data: BriefData): string | null {
  const parts = [
    data.regimes.length > 0 ? `Trend: ${data.regimes.map(regimeWords).join(', ')}` : null,
    data.fearGreed ? `mood: ${fearGreedLabel(data.fearGreed.value).toLowerCase()} (${data.fearGreed.value})` : null,
  ].filter(Boolean);
  return parts.length > 0 ? `${parts.join('; ')}.` : null;
}

function moneyLine(stablecoins: BriefData['stablecoins']): string | null {
  if (!stablecoins) return null;
  const month = stablecoins.change30d !== null;
  const change = stablecoins.change30d ?? stablecoins.change7d;
  if (change === null) return null;
  const verb = Number(change) < 0 ? 'leaving' : 'arriving';
  return `Money is ${verb}: stablecoins ${signedPercentOf(change)} in ${month ? '30' : '7'} days.`;
}

function watchLine(data: BriefData): string | null {
  const btc = data.volatility.find((v) => v.coin === 'BTC');
  const top = data.fed?.outcomes[0];
  const size = btc && Number(btc.value) >= 60 ? 'big' : 'calm';
  const watch = [
    btc ? `options expect ${size} moves (BTC ${percentOf(String(Number(btc.value) / 100))} a year)` : null,
    top && data.fed
      ? `the Fed on ${formatDay(data.fed.meeting + 'T12:00:00Z')}: ${top.outcome.toLowerCase()} at ${percentOf(top.probability)}`
      : null,
  ].filter(Boolean);
  return watch.length > 0 ? `Watch: ${watch.join('; ')}.` : null;
}

/** The day in two or three sentences: the trend and the mood, the money, then what may move it. */
export function briefLines(data: BriefData): string[] {
  return [trendLine(data), moneyLine(data.stablecoins), watchLine(data)].filter((l): l is string => l !== null);
}
