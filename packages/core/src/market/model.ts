import type { DecimalString } from '../decimal.ts';
import type { Provider } from '../portfolio/ports.ts';

/**
 * Market context (ADR 0034, SM-2c): public market figures read from many sources, each one a
 * number about a subject on a venue at a moment. One shape for every source keeps one series.
 */

/** What a figure measures, and its unit. */
export const MARKET_METRICS = [
  /** USD. */
  'price',
  /** Fraction over the last 24 hours (0.05 = +5%). */
  'price-change-24h',
  /** Funding rate per hour, as a fraction (positive: longs pay shorts). */
  'funding',
  /** USD notional of the open positions. */
  'open-interest',
  /** USD traded over the last 24 hours. */
  'volume-24h',
  /** Share of the venue's top traders' accounts that are long, 0 to 1. */
  'top-trader-long-share',
  /** Share of all the venue's accounts that are long, 0 to 1. */
  'account-long-share',
  /** Taker buy volume over taker sell volume (above 1: buyers press). */
  'taker-buy-sell-ratio',
  /** 0 (extreme fear) to 100 (extreme greed). */
  'fear-greed',
  /** Implied volatility, annualised, in percent (Deribit DVOL). */
  'implied-volatility',
  /** USD of stablecoins in circulation. */
  'stablecoin-supply',
  /** Share of the whole crypto market cap, 0 to 1 (stablecoins included in the whole). */
  'dominance',
  /** USD value of the whole crypto market. */
  'market-cap',
  /** Its fraction of change over the last 24 hours. */
  'market-cap-change-24h',
  /** USD deposited in DeFi. */
  'tvl',
  /** USD traded on DEXs over the last 24 hours. */
  'dex-volume-24h',
  /** The last 7 days of trading on DEXs over the 7 before, minus one. */
  'dex-volume-change-7d',
  /** USD stolen in one hack (0 when not known), at its day. */
  'hack-loss',
  /** Probability of one outcome of the next Fed decision, 0 to 1. */
  'fed-decision',
  /** 1 bull, 0 range, -1 bear (see `marketRegime`). */
  'regime',
  /** Fraction over the last 30 days. */
  'return-30d',
  /** Price over its 200-day average, minus one. */
  'sma-200-distance',
  /** Coinbase's USD price over Binance's in USDT (made USD), minus one: US buyers ahead when positive. */
  'coinbase-premium',
  /** Open interest of the puts over the calls, every expiry. */
  'put-call-ratio',
  /** Implied volatility of the 25-delta put minus the 25-delta call at about 30 days, in points. */
  'skew-25d',
  /** USD of long positions liquidated in the hour (forced sales). */
  'liquidations-long',
  /** USD of short positions liquidated in the hour (forced buys). */
  'liquidations-short',
] as const;
export type MarketMetricKind = (typeof MARKET_METRICS)[number];

/** Subject of the figures about the whole market (fear and greed, stablecoins, the Fed). */
export const WHOLE_MARKET = 'market';

export interface MarketMetric {
  /** Where the figure is measured: `hyperliquid`, `binance`, `bybit`, `deribit`, `polymarket`... */
  readonly venue: string;
  readonly metric: MarketMetricKind;
  /** A coin (`BTC`), `market`, a network or a DEX by name, who a hack hit, or for the Fed `meeting date|outcome` (`2026-12-10|25 bps increase`). */
  readonly subject: string;
  readonly value: DecimalString;
  /** When the figure was measured. */
  readonly at: Date;
}

/**
 * The coins a reading is about: the Hyperliquid coins described (`BTC`, `kPEPE`). A source listing
 * every coin of its venue keeps only these, under their Hyperliquid name.
 */
export interface MarketScope {
  readonly coins: readonly string[];
}

/**
 * A source of market figures; one call reads all it gives, failures are the caller's to isolate.
 * Without a scope, a venue-wide source gives every coin it lists, under its own name.
 */
export interface MarketMetricsProvider extends Provider {
  metrics(scope?: MarketScope): Promise<readonly MarketMetric[]>;
}
