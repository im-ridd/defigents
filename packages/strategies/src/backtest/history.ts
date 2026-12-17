import type { CandleSource, DailyClose, FundingRate, MarketCandle, MarketRegime } from '@defigents/core';

/**
 * The history a backtest runs on (Agents 4-4): the market's candles of the strategy's timeframe,
 * the funding it paid each hour, and the daily closes of the market and of BTC for the regime.
 */

/** A stored candle, with whose it is (the venue's own, or Binance's for the years before). */
export interface BacktestCandle extends MarketCandle {
  readonly source: CandleSource;
}

export interface BacktestHistory {
  /** Candles of the strategy's timeframe, oldest first, one per start. */
  readonly candles: readonly BacktestCandle[];
  /** Hourly funding of the market, oldest first. */
  readonly funding: readonly FundingRate[];
  /** Daily closes, oldest first: of the market and of BTC (the same for BTC's market). */
  readonly daily: { readonly market: readonly DailyClose[]; readonly btc: readonly DailyClose[] };
}

/** The market phase of a moment (ADR 0044): the regime of the market, or unknown before 200 days. */
export type Phase = MarketRegime | 'unknown';

export const PHASES: readonly Phase[] = ['bull', 'range', 'bear', 'unknown'];
