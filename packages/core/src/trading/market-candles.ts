import type { AssetId } from '../ids/caip.ts';
import type { DecimalString } from '../decimal.ts';
import type { Candle, Provider } from '../portfolio/ports.ts';

/**
 * The history of a market for the strategies (Agents 4-4, ADR 0044): its candles with the volume,
 * and the funding it paid, kept in the database for backtests and the warm-up of bots. A source
 * either is the market's venue (Hyperliquid) or stands for it with the same coin's perp elsewhere
 * (Binance, for the years before the venue's own history).
 */

/** The intervals a strategy decides on, and the ones kept in the history. */
export const MARKET_CANDLE_INTERVALS = ['15m', '1h', '4h', '1d'] as const;
export type MarketCandleInterval = (typeof MARKET_CANDLE_INTERVALS)[number];

const MINUTE_MS = 60_000;

/** Length of one candle of each interval, in milliseconds (candles align to UTC midnight). */
export const MARKET_CANDLE_MS: Readonly<Record<MarketCandleInterval, number>> = {
  '15m': 15 * MINUTE_MS,
  '1h': 60 * MINUTE_MS,
  '4h': 240 * MINUTE_MS,
  '1d': 1440 * MINUTE_MS,
};

/** Where a candle comes from: the venue itself, or the same coin's perp on Binance. */
export const CANDLE_SOURCES = ['hyperliquid', 'binance'] as const;
export type CandleSource = (typeof CANDLE_SOURCES)[number];

/** A candle with the quantity traded in it, in the market's base coin. */
export interface MarketCandle extends Candle {
  readonly volume: DecimalString;
}

export interface MarketCandleRequest {
  readonly market: AssetId;
  readonly interval: MarketCandleInterval;
  /** The first candle start wanted; the source may start later (a newer market, a shorter history). */
  readonly from: Date;
  /** The last candle start wanted (included). */
  readonly to: Date;
}

export interface MarketCandleProvider extends Provider {
  readonly source: CandleSource;
  /** Candles one request returns at most. */
  readonly maxCandles: number;
  /** Whether the source has a series for the market: its own, or the same coin's perp. */
  supports(market: AssetId): boolean;
  /**
   * Candles starting between `from` and `to`, oldest first; the newest may still be open. None
   * for a market the source does not have, or a window before its history.
   */
  marketCandles(request: MarketCandleRequest): Promise<readonly MarketCandle[]>;
}

/** The candles already closed at `now`: the open one is still moving. */
export function closedCandles<C extends Candle>(
  candles: readonly C[],
  interval: MarketCandleInterval,
  now: number,
): C[] {
  const length = MARKET_CANDLE_MS[interval];
  return candles.filter((c) => c.start.getTime() + length <= now);
}

/** Funding of one hour, per hour (the unit of the `funding` metric, ADR 0034). */
export interface FundingRate {
  /** Start of the hour the rate accrued over; it is paid at the end of that hour. */
  readonly at: Date;
  readonly rate: DecimalString;
}

export interface FundingHistoryRequest {
  readonly market: AssetId;
  /** The first hour wanted and the last one (included). */
  readonly from: Date;
  readonly to: Date;
}

/** Funding paid in the past by a venue's perp (Agents 4-4): the cost of holding it in a backtest. */
export interface FundingHistoryProvider extends Provider {
  /** The venue name of the market series (`hyperliquid`, `binance`). */
  readonly venue: string;
  /** Hours one request covers at most. */
  readonly maxHours: number;
  supports(market: AssetId): boolean;
  /** Hourly rates between `from` and `to`, oldest first; none before the market's history. */
  fundingHistory(request: FundingHistoryRequest): Promise<readonly FundingRate[]>;
}
