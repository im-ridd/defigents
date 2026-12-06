import { addDecimals, compareDecimals, multiplyDecimals } from '../decimal-math.ts';
import { decimal, type DecimalString } from '../decimal.ts';
import type { PerpSide } from './model.ts';

/**
 * Positioning (ADR 0033, SM-2b): how a group of traders is positioned on each coin, counted from
 * their open positions. Pure: the same count serves the best candidates (stored hour by hour) and
 * the followed wallets (counted on the fly).
 */

/** Traders the positioning of the best candidates is counted on. */
export const POSITIONING_COHORT = 100;
/**
 * Styles hidden from Discover by default and left out of the cohort: their positions say nothing
 * about a view on the market.
 */
export const HIDDEN_TRADER_STYLES: readonly string[] = ['bot', 'market-maker', 'scalper', 'inactive'];

/** An open position of a trader, as the positioning reads it. */
export interface HeldPosition {
  readonly address: string;
  /** `venue:hyperliquid/perp:BTC`. */
  readonly asset: string;
  readonly side: PerpSide;
  /** USD notional, positive. */
  readonly value: DecimalString;
}

export interface CoinPositioning {
  readonly asset: string;
  /** Traders long and short on the coin. */
  readonly longs: number;
  readonly shorts: number;
  /** USD held long and short, positive. */
  readonly longUsd: DecimalString;
  readonly shortUsd: DecimalString;
}

const ZERO = decimal('0');
const MINUS_ONE = decimal('-1');

/** Long minus short, in USD: positive when the group leans long. */
export function netExposure(coin: Pick<CoinPositioning, 'longUsd' | 'shortUsd'>): DecimalString {
  return addDecimals(coin.longUsd, multiplyDecimals(coin.shortUsd, MINUS_ONE));
}

function gross(coin: CoinPositioning): DecimalString {
  return addDecimals(coin.longUsd, coin.shortUsd);
}

interface Totals {
  longs: Set<string>;
  shorts: Set<string>;
  longUsd: DecimalString;
  shortUsd: DecimalString;
}

/** The positioning of a group on each coin it holds, the most held first. */
export function positioningOf(positions: readonly HeldPosition[]): CoinPositioning[] {
  const coins = new Map<string, Totals>();
  for (const p of positions) {
    const totals = coins.get(p.asset) ?? { longs: new Set(), shorts: new Set(), longUsd: ZERO, shortUsd: ZERO };
    if (p.side === 'long') {
      totals.longs.add(p.address);
      totals.longUsd = addDecimals(totals.longUsd, p.value);
    } else {
      totals.shorts.add(p.address);
      totals.shortUsd = addDecimals(totals.shortUsd, p.value);
    }
    coins.set(p.asset, totals);
  }
  return [...coins.entries()]
    .map(([asset, t]) => ({
      asset,
      longs: t.longs.size,
      shorts: t.shorts.size,
      longUsd: t.longUsd,
      shortUsd: t.shortUsd,
    }))
    .sort((a, b) => compareDecimals(gross(b), gross(a)) || a.asset.localeCompare(b.asset));
}
