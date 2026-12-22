import type { StrategyDefinitionInput } from '../definition/schema.ts';

/**
 * A faster strategy than the trend following one (about seven trades a month on each market): the
 * break of the last three days' range on hourly candles, with the 4-hour trend as a filter. Version 1
 * is a draft chosen on February 2024 to January 2026 only; on the data kept apart it did well in 2020
 * to 2023 and badly in 2026 (docs/research/06-strategia-breakout-1h.md), so it runs only in paper. SOL
 * was added with the parameters unchanged (docs/research/07-strategie-veloci.md).
 */
export const BREAKOUT_V1: StrategyDefinitionInput = {
  id: 'breakout',
  version: 1,
  name: 'Breakout',
  summary:
    'Trades BTC, ETH or SOL on hourly candles. It goes long when the price closes above the highest price of the last ' +
    '3 days while the 4-hour trend is up, short in the mirror case, and closes when the price breaks the last day ' +
    'the other way. Many small losses and a few large gains: about one trade in four wins. Every position has a stop ' +
    'and a trailing stop at multiples of the volatility (ATR) and risks a fixed share of the budget.',
  phases: ['bull', 'bear'],
  paperOnly: true,
  venue: 'hyperliquid',
  timeframe: '1h',
  filterTimeframe: '4h',
  indicators: {
    entryRange: { type: 'donchian', params: { period: 72, excludeCurrent: true } },
    exitRange: { type: 'donchian', params: { period: 24, excludeCurrent: true } },
    trend: { type: 'ema', params: { period: 75 }, series: 'filter' },
    atr: { type: 'atr', params: { period: 14 } },
  },
  entry: {
    long: {
      op: 'and',
      conditions: [
        { op: 'above', left: { bar: 'close' }, right: { indicator: 'entryRange', output: 'upper' } },
        { op: 'above', left: { bar: 'close', series: 'filter' }, right: { indicator: 'trend' } },
      ],
    },
    short: {
      op: 'and',
      conditions: [
        { op: 'below', left: { bar: 'close' }, right: { indicator: 'entryRange', output: 'lower' } },
        { op: 'below', left: { bar: 'close', series: 'filter' }, right: { indicator: 'trend' } },
      ],
    },
  },
  exit: {
    long: { op: 'below', left: { bar: 'close' }, right: { indicator: 'exitRange', output: 'lower' } },
    short: { op: 'above', left: { bar: 'close' }, right: { indicator: 'exitRange', output: 'upper' } },
  },
  sizing: { kind: 'risk', bps: 100 },
  leverage: 3,
  exits: {
    stop: { indicator: 'atr', multiple: 2 },
    trailing: { distance: { indicator: 'atr', multiple: 6 } },
  },
  protections: { maxDailyLossBps: 500, maxTotalLossBps: 2_500, losingStreak: { losses: 4, pauseBars: 24 } },
  params: {
    markets: ['BTC', 'ETH', 'SOL'],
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
