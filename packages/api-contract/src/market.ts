import { z } from 'zod';
import { isoDate } from './common.ts';
import { decimalString } from './portfolio.ts';
import { storyAsset } from './smart-money.ts';

/**
 * Market context (ADR 0034, SM-2c): public figures about the whole market and the most traded
 * coins, with the best traders' side next to the crowd's. Fractions as decimal strings (0.05 = 5%).
 */

/** A figure at a moment. */
const pointView = z.object({ at: isoDate, value: decimalString });

export const marketRegimes = ['bull', 'bear', 'range'] as const;

/** The trend of a major from its daily closes. */
export const regimeView = z.object({
  coin: z.string(),
  regime: z.enum(marketRegimes),
  /** Over the last 30 days. */
  return30d: decimalString,
  /** Price over its 200-day average, minus one. */
  sma200Distance: decimalString,
});
export type RegimeView = z.infer<typeof regimeView>;

/** Crypto Fear & Greed, 0 (extreme fear) to 100 (extreme greed), daily. */
export const fearGreedView = z.object({
  value: decimalString,
  weekAgo: decimalString.nullable(),
  monthAgo: decimalString.nullable(),
  /** The last month, oldest first. */
  history: z.array(pointView),
});
export type FearGreedView = z.infer<typeof fearGreedView>;

/**
 * Bitcoin's share of the whole crypto market cap, 0 to 1 (CoinGecko, stablecoins in the whole),
 * hourly: a day, a week and a month ago when read then.
 */
export const dominanceView = z.object({
  coin: z.string(),
  value: decimalString,
  dayAgo: decimalString.nullable(),
  weekAgo: decimalString.nullable(),
  monthAgo: decimalString.nullable(),
  /** The last month, a point every 4 hours, oldest first. */
  history: z.array(pointView),
});
export type DominanceView = z.infer<typeof dominanceView>;

/** The value of the whole crypto market in USD (CoinGecko), hourly. */
export const marketCapView = z.object({
  valueUsd: decimalString,
  /** Traded over the last 24 hours, everywhere. */
  volume24hUsd: decimalString.nullable(),
  /** Changes as fractions; null without a reading then. */
  change24h: decimalString.nullable(),
  change7d: decimalString.nullable(),
  change30d: decimalString.nullable(),
  /** The last month, a point every 4 hours, oldest first. */
  history: z.array(pointView),
});
export type MarketCapView = z.infer<typeof marketCapView>;

/** What one network holds, in USD, with its change in a week as a fraction. */
export const chainPartView = z.object({
  chain: z.string(),
  valueUsd: decimalString,
  change7d: decimalString.nullable(),
});
export type ChainPartView = z.infer<typeof chainPartView>;

/** Money deposited in DeFi, in USD (DefiLlama), daily. */
export const defiTvlView = z.object({
  valueUsd: decimalString,
  change7d: decimalString.nullable(),
  change30d: decimalString.nullable(),
  /** The last month, a point a day, oldest first. */
  history: z.array(pointView),
  /** The networks holding the most, the largest first. */
  chains: z.array(chainPartView),
});
export type DefiTvlView = z.infer<typeof defiTvlView>;

/** Trading on DEXs over the last 24 hours, in USD (DefiLlama). */
export const dexVolumeView = z.object({
  volume24hUsd: decimalString,
  /** The last 7 days against the 7 before, as a fraction. */
  change7d: decimalString.nullable(),
  /** The most used, the largest first. */
  dexs: z.array(z.object({ name: z.string(), volume24hUsd: decimalString, change7d: decimalString.nullable() })),
});
export type DexVolumeView = z.infer<typeof dexVolumeView>;

/** Crypto stolen in hacks over the last 30 days, in USD (DefiLlama). */
export const hacksView = z.object({
  lostUsd: decimalString,
  /** Hacks counted, the ones without a known amount included. */
  count: z.number().int(),
  /** Stolen in the 30 days before. */
  previousUsd: decimalString,
  /** Stolen on each of the last 30 days, oldest first, the days without a hack included. */
  days: z.array(pointView),
  /** The largest of the last 30 days, the largest first. */
  largest: z.array(z.object({ name: z.string(), at: isoDate, lostUsd: decimalString })),
});
export type HacksView = z.infer<typeof hacksView>;

/** Stablecoins in circulation, in USD: money ready to buy. */
export const stablecoinsView = z.object({
  valueUsd: decimalString,
  /** Change as a fraction; null without a reading then. */
  change7d: decimalString.nullable(),
  change30d: decimalString.nullable(),
  /** The last month, a point a day, oldest first. */
  history: z.array(pointView),
  /** The networks holding the most (SM-2h), the largest first. */
  chains: z.array(chainPartView),
});
export type StablecoinsView = z.infer<typeof stablecoinsView>;

/** A figure of a major (BTC, ETH) now and a day before. */
export const majorGaugeView = z.object({
  coin: z.string(),
  value: decimalString,
  dayAgo: decimalString.nullable(),
});
export type MajorGaugeView = z.infer<typeof majorGaugeView>;

/** What the options on a major say (SM-2h, Deribit). */
export const optionsView = z.object({
  coin: z.string(),
  /** Puts open over calls open (above 1: more protection than bets on a rise). */
  putCallRatio: decimalString.nullable(),
  /** 25-delta put minus call implied volatility at about a month, in points (positive: fear). */
  skew25d: decimalString.nullable(),
  skew25dDayAgo: decimalString.nullable(),
});
export type OptionsView = z.infer<typeof optionsView>;

/** What Polymarket's bettors expect of the next Fed meeting. */
export const fedView = z.object({
  /** Day of the decision (`2026-12-09`). */
  meeting: z.string(),
  /** The most likely first; probability 0 to 1. */
  outcomes: z.array(z.object({ outcome: z.string(), probability: decimalString })),
});
export type FedView = z.infer<typeof fedView>;

/** Funding per year as a fraction (positive: longs pay shorts) on one venue (`okx`, `hyperliquid`...). */
export const venueFundingView = z.object({ venue: z.string(), yearly: decimalString });
export type VenueFundingView = z.infer<typeof venueFundingView>;

/** Open interest in USD over the venues read (SM-2h), each venue's part the largest first. */
export const openInterestTotalView = z.object({
  usd: decimalString,
  venues: z.array(z.object({ venue: z.string(), usd: decimalString })),
});
export type OpenInterestTotalView = z.infer<typeof openInterestTotalView>;

/** USD of long and of short positions liquidated (SM-2h). */
export const liquidationSidesView = z.object({ longUsd: decimalString, shortUsd: decimalString });
export type LiquidationSidesView = z.infer<typeof liquidationSidesView>;

/**
 * Liquidated over the last 24 hours on Binance, Bybit and OKX, each venue apart, the largest first.
 * Binance sends at most one liquidation a second per coin: in a crash its part is too low.
 */
export const coinLiquidationsView = liquidationSidesView.extend({
  venues: z.array(liquidationSidesView.extend({ venue: z.string() })),
});
export type CoinLiquidationsView = z.infer<typeof coinLiquidationsView>;

/** The whole market's liquidations over 24 hours, with the most liquidated coins. */
export const liquidationsView = coinLiquidationsView.extend({
  coins: z.array(liquidationSidesView.extend({ coin: z.string() })),
});
export type LiquidationsView = z.infer<typeof liquidationsView>;

/** The crowd's side on the largest venues: shares of accounts long, 0 to 1. Majors only. */
export const crowdView = z.object({
  /** Binance's top traders. */
  topTraders: decimalString.nullable(),
  /** Every Binance account. */
  binanceAccounts: decimalString.nullable(),
  /** Every Bybit account. */
  bybitAccounts: decimalString.nullable(),
  /** Every OKX account. */
  okxAccounts: decimalString.nullable(),
  /** Binance taker buy over sell volume in the last hour (above 1: buyers press). */
  takerBuySell: decimalString.nullable(),
});
export type CrowdView = z.infer<typeof crowdView>;

/** The best analysed traders on Hyperliquid holding the coin (SM-2b). */
export const smartSideView = z.object({
  longs: z.number().int(),
  shorts: z.number().int(),
  /** Share of those traders that are long, 0 to 1: comparable with the crowd's shares. */
  longShare: decimalString,
  netUsd: decimalString,
});
export type SmartSideView = z.infer<typeof smartSideView>;

export const marketCoinView = storyAsset.extend({
  coin: z.string(),
  price: decimalString.nullable(),
  change24h: decimalString.nullable(),
  volume24hUsd: decimalString.nullable(),
  /** Open interest on Hyperliquid, and its change in a day as a fraction. */
  openInterestUsd: decimalString.nullable(),
  openInterestChange24h: decimalString.nullable(),
  /** On each venue that lists the coin, the highest first. */
  funding: z.array(venueFundingView),
  /** Null before any venue's open interest is read. */
  openInterestTotal: openInterestTotalView.nullable(),
  /** Null before any liquidation of the coin is read. */
  liquidations24h: coinLiquidationsView.nullable(),
  /** Null for the coins whose crowd is not read. */
  crowd: crowdView.nullable(),
  /** Null when none of the best traders holds it. */
  smartMoney: smartSideView.nullable(),
});
export type MarketCoinView = z.infer<typeof marketCoinView>;

/** The rules of the market signals (SM-2d); the same list as `SIGNAL_KINDS` in core. */
export const marketSignalKinds = [
  'crowd-long',
  'crowd-short',
  'smart-vs-crowd',
  'funding-high',
  'funding-low',
  'new-longs',
  'new-shorts',
  'extreme-fear',
  'extreme-greed',
  'trend',
  'coinbase-premium',
  'options-skew',
  'long-liquidations',
  'short-liquidations',
] as const;
export type MarketSignalKind = (typeof marketSignalKinds)[number];

/** A rule that fires now: the move it expects on a coin, and the figures behind it. */
export const marketSignalView = z.object({
  kind: z.enum(marketSignalKinds),
  coin: z.string(),
  direction: z.enum(['up', 'down']),
  facts: z.record(z.string(), decimalString),
});
export type MarketSignalView = z.infer<typeof marketSignalView>;

/** How the signals of one rule went after a number of days. */
export const horizonResultView = z.object({
  count: z.number().int(),
  /** Share that moved the expected way, 0 to 1. */
  hitRate: decimalString.nullable(),
  /** Average return in the expected direction (positive: the rule was right on average). */
  averageReturn: decimalString.nullable(),
});
export type HorizonResultView = z.infer<typeof horizonResultView>;

export const signalRecordView = z.object({
  kind: z.enum(marketSignalKinds),
  /** Days and coins it fired on. */
  observations: z.number().int(),
  after1d: horizonResultView,
  after3d: horizonResultView,
  after7d: horizonResultView,
});
export type SignalRecordView = z.infer<typeof signalRecordView>;

export const marketResponse = z.object({
  /** The newest figure; null before the first reading. */
  updatedAt: isoDate.nullable(),
  regimes: z.array(regimeView),
  /** Bitcoin's price over the last month, a point every 4 hours, oldest first. */
  bitcoinPrices: z.array(pointView),
  fearGreed: fearGreedView.nullable(),
  stablecoins: stablecoinsView.nullable(),
  /** Null before the first reading, as the ones below. */
  marketCap: marketCapView.nullable(),
  defiTvl: defiTvlView.nullable(),
  dexVolume: dexVolumeView.nullable(),
  hacks: hacksView.nullable(),
  dominance: dominanceView.nullable(),
  /** Implied volatility of the options over the next 30 days, annualised, in percent (Deribit's DVOL). */
  volatility: z.array(majorGaugeView),
  /**
   * Coinbase price over Binance's, minus one, as a fraction (SM-2h): positive when US buyers press.
   */
  coinbasePremium: z.array(majorGaugeView),
  options: z.array(optionsView),
  /** Null before any liquidation is read. */
  liquidations: liquidationsView.nullable(),
  fed: fedView.nullable(),
  /** The most traded on Hyperliquid first. */
  coins: z.array(marketCoinView),
  /** The rules that fire now, the whole market's first. */
  signals: z.array(marketSignalView),
  /** How the recorded signals went; `since` is the first one recorded, null before any. */
  trackRecord: z.object({ since: isoDate.nullable(), rules: z.array(signalRecordView) }),
});
export type MarketResponse = z.infer<typeof marketResponse>;
