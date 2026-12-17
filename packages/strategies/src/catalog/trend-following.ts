import type { StrategyDefinitionInput } from '../definition/schema.ts';

/**
 * The first curated strategy (Agents 4, "Decisioni prese"): trend following on BTC or ETH, 4-hour
 * candles with the daily trend as a filter, long and short, the initial stop and the trailing stop
 * in multiples of the ATR, a fixed risk per trade. Version 1 is a draft: its exact rules come out of
 * the backtests (Agents 4-10).
 */
export const TREND_FOLLOWING_V1: StrategyDefinitionInput = {
  id: 'trend-following',
  version: 1,
  name: 'Trend following',
  summary:
    'Follows the trend of BTC or ETH on 4-hour candles. It goes long when the fast average crosses above the slow one ' +
    'while the daily close is above its 50-day average, short in the mirror case, and closes on the opposite crossing. ' +
    'Every position has a stop and a trailing stop at multiples of the volatility (ATR) and risks a fixed share of the budget.',
  phases: ['bull', 'bear'],
  venue: 'hyperliquid',
  timeframe: '4h',
  filterTimeframe: '1d',
  indicators: {
    fast: { type: 'ema', params: { period: 20 } },
    slow: { type: 'ema', params: { period: 50 } },
    trend: { type: 'ema', params: { period: 50 }, series: 'filter' },
    atr: { type: 'atr', params: { period: 14 } },
  },
  entry: {
    long: {
      op: 'and',
      conditions: [
        { op: 'crosses-above', left: { indicator: 'fast' }, right: { indicator: 'slow' } },
        { op: 'above', left: { bar: 'close', series: 'filter' }, right: { indicator: 'trend' } },
      ],
    },
    short: {
      op: 'and',
      conditions: [
        { op: 'crosses-below', left: { indicator: 'fast' }, right: { indicator: 'slow' } },
        { op: 'below', left: { bar: 'close', series: 'filter' }, right: { indicator: 'trend' } },
      ],
    },
  },
  exit: {
    long: { op: 'crosses-below', left: { indicator: 'fast' }, right: { indicator: 'slow' } },
    short: { op: 'crosses-above', left: { indicator: 'fast' }, right: { indicator: 'slow' } },
  },
  sizing: { kind: 'risk', bps: 100 },
  leverage: 3,
  exits: {
    stop: { indicator: 'atr', multiple: 2.5 },
    trailing: { distance: { indicator: 'atr', multiple: 3 } },
  },
  protections: { maxDailyLossBps: 500, maxTotalLossBps: 2_500, losingStreak: { losses: 4, pauseBars: 6 } },
  params: {
    markets: ['BTC', 'ETH'],
    budget: { min: '50', max: '5000' },
    risk: {
      default: 'medium',
      levels: {
        low: { sizeFactor: 0.5, leverage: 2 },
        medium: { sizeFactor: 1, leverage: 3 },
        high: { sizeFactor: 1.5, leverage: 3 },
      },
    },
  },
};
