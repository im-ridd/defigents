import type { MarketCoinView, RegimeView } from '@defigents/api-contract';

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
