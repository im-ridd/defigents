import { strategyDefinitionSchema, type StrategyDefinitionInput } from '../definition/schema.ts';
import { calmOnly } from './calm-only.ts';

/**
 * Entries at the market's own levels: the break of the nearest turning point on hourly candles, with
 * the 4-hour trend as a filter (about 14 trades a month on each market). Chosen on February 2024 to
 * January 2026 only; on the other years it gains on average, unevenly and with deep drawdowns
 * (docs/research/08-supporti-e-resistenze.md). A draft: it runs only in paper.
 */
export const SUPPORT_RESISTANCE_V1: StrategyDefinitionInput = {
  id: 'support-resistance',
  version: 1,
  name: 'Support & resistance',
  summary:
    'Trades BTC, ETH or SOL on hourly candles at the levels a trader would draw: the market’s latest turning points. ' +
    'It goes long when the price closes above the nearest resistance while the 4-hour trend is up, short below the ' +
    'nearest support while it is down, and closes when the price breaks the last 2 days the other way. Many small ' +
    'losses and a few large gains. Every position has a stop and a trailing stop at multiples of the volatility ' +
    '(ATR) and risks a fixed share of the budget.',
  phases: ['bull', 'bear'],
  paperOnly: true,
  venue: 'hyperliquid',
  timeframe: '1h',
  filterTimeframe: '4h',
  indicators: {
    levels: { type: 'swing-levels', params: { strength: 20, keep: 12 } },
    exitRange: { type: 'donchian', params: { period: 48, excludeCurrent: true } },
    trend: { type: 'ema', params: { period: 75 }, series: 'filter' },
    atr: { type: 'atr', params: { period: 14 } },
  },
  entry: {
    long: {
      op: 'and',
      conditions: [
        { op: 'above', left: { bar: 'close' }, right: { indicator: 'levels', output: 'resistance' } },
        { op: 'above', left: { bar: 'close', series: 'filter' }, right: { indicator: 'trend' } },
      ],
    },
    short: {
      op: 'and',
      conditions: [
        { op: 'below', left: { bar: 'close' }, right: { indicator: 'levels', output: 'support' } },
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

/**
 * Version 1 of the strategy above, but no entry while Bitcoin is agitated: there it lost, on average, in 2020 to 2026
 * (docs/research/17-fasi-di-mercato.md). The two run side by side in paper to see whether it still holds.
 */
export const SUPPORT_RESISTANCE_CALM_V1: StrategyDefinitionInput = calmOnly(
  strategyDefinitionSchema.parse(SUPPORT_RESISTANCE_V1),
  {
    id: 'support-resistance-calm',
    name: 'Breakout, nearest level, calm BTC only',
    summary:
      'Like “Breakout, nearest level”, but it opens only while Bitcoin is calm: its daily moves of the last 30 days are ' +
      'not above their usual size in the last 3 years, checked once a day at 00:00 UTC. It goes long above the nearest ' +
      'resistance with the 4-hour trend up, short below the nearest support with it down. An open position keeps its ' +
      'stop and exits even if Bitcoin becomes agitated. It can open nothing for weeks.',
  },
);
