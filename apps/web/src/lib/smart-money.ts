import type { PositionedTraderView, PositioningSideView } from '@defigents/api-contract';
import { percentFormat, signedPercent } from './pnl.ts';

/** Words and small calculations about how the best traders are placed (ADR 0033). Display only. */

/** A fraction as a signed percentage ("0.125" → "+12.5%"), empty without one. */
export function fractionPercent(value: string | null | undefined, places = 1): string {
  if (value === null || value === undefined) return '';
  return signedPercent(Number(value) * 100, places);
}

/** A fraction as a plain percentage ("0.1" → "10%"), "—" without one. */
export function plainPercent(value: string | null | undefined): string {
  if (value === null || value === undefined) return '—';
  return `${percentFormat(1).format(Number(value) * 100)}%`;
}

/** Share of the money held long, 0 to 100, for the long/short bar. */
export function longPercent(side: Pick<PositioningSideView, 'longUsd' | 'shortUsd'>): number {
  const long = Number(side.longUsd);
  const total = long + Number(side.shortUsd);
  return total > 0 ? (long / total) * 100 : 50;
}

/** "23 long · 7 short". */
export function sidesText(side: Pick<PositioningSideView, 'longs' | 'shorts'>): string {
  return `${String(side.longs)} long · ${String(side.shorts)} short`;
}

/** Perp coins on Hyperliquid have plain names: a symbol like "BTC" can have one, "USDC.e" cannot. */
export function perpCoinName(symbol: string | null): string | undefined {
  return symbol !== null && /^[A-Za-z0-9]{1,20}$/.test(symbol) ? symbol : undefined;
}

/** The sides of the traders listed on a coin, as the bar and the counts show them (display only). */
export function tradersSides(
  traders: readonly Pick<PositionedTraderView, 'side' | 'valueUsd'>[],
): Pick<PositioningSideView, 'longs' | 'shorts' | 'longUsd' | 'shortUsd'> {
  const longs = traders.filter((t) => t.side === 'long');
  const shorts = traders.filter((t) => t.side === 'short');
  const total = (list: typeof traders): string => String(list.reduce((sum, t) => sum + Number(t.valueUsd), 0));
  return { longs: longs.length, shorts: shorts.length, longUsd: total(longs), shortUsd: total(shorts) };
}
