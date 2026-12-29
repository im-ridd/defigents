import {
  decimal,
  HYPERLIQUID,
  hyperliquidPriceRule,
  lotOfDecimals,
  perpAssetId,
  type DecimalString,
  type Instrument,
} from '@defigents/core';
import type { StrategyDefinitionInput } from '../definition/schema.ts';
import type { Bar } from '../indicators/bar.ts';
import type { SwingsState } from '../market/btc-swings.ts';
import type { BotAccount, StrategyEvent } from './events.ts';

/** Shared test data of the strategy step. */

export const d = (value: string): DecimalString => decimal(value);

export const HOUR = 3_600_000;
/** Monday 14 December 2026, 00:00 UTC. */
export const START = Date.UTC(2026, 11, 14);

/** Hyperliquid's BTC perp: 5 size decimals, prices with 5 figures and at most 1 decimal. */
export const BTC_PERP: Instrument = {
  venue: HYPERLIQUID,
  market: perpAssetId(HYPERLIQUID, 'BTC'),
  symbol: 'BTC',
  venueRef: '0',
  kind: 'perp',
  lot: lotOfDecimals(5),
  price: hyperliquidPriceRule('perp', 5),
  minNotional: d('10'),
  maxLeverage: 40,
};

/**
 * Two simple averages crossing, a stop at 2 ATR and a take profit at 2R, 1% risked per position:
 * small periods, so the numbers can be followed by hand.
 */
export function crossDefinition(overrides: Partial<StrategyDefinitionInput> = {}): StrategyDefinitionInput {
  return {
    id: 'test-cross',
    version: 1,
    name: 'Test cross',
    summary: 'Two moving averages crossing.',
    phases: ['bull', 'bear'],
    venue: 'hyperliquid',
    timeframe: '1h',
    indicators: {
      fast: { type: 'sma', params: { period: 2 } },
      slow: { type: 'sma', params: { period: 4 } },
      atr: { type: 'atr', params: { period: 2 } },
    },
    entry: {
      long: { op: 'crosses-above', left: { indicator: 'fast' }, right: { indicator: 'slow' } },
      short: { op: 'crosses-below', left: { indicator: 'fast' }, right: { indicator: 'slow' } },
    },
    exit: { long: { op: 'below', left: { bar: 'close' }, right: { indicator: 'slow' } } },
    sizing: { kind: 'risk', bps: 100 },
    leverage: 5,
    exits: { stop: { indicator: 'atr', multiple: 2 }, takeProfits: [{ at: { r: 2 }, percent: 100 }] },
    protections: { maxDailyLossBps: 500, maxTotalLossBps: 2_000, losingStreak: { losses: 2, pauseBars: 3 } },
    params: {
      markets: ['BTC', 'ETH'],
      budget: { min: '100', max: '10000' },
      risk: {
        default: 'medium',
        levels: {
          low: { sizeFactor: 0.5, leverage: 2 },
          medium: { sizeFactor: 1, leverage: 3 },
          high: { sizeFactor: 2, leverage: 5 },
        },
      },
    },
    ...overrides,
  };
}

/** An hourly candle from `START`: high and low one above and below the close. */
export function hourBar(index: number, close: number): Bar {
  return { time: START + index * HOUR, open: close, high: close + 1, low: close - 1, close, volume: 10 };
}

export const FLAT: BotAccount = { position: d('0'), equity: d('1000'), resultToday: d('0'), resultTotal: d('0') };

export function barEvent(
  index: number,
  close: number,
  account: Partial<BotAccount> = {},
  regime: 'bull' | 'range' | 'bear' | null = null,
  btcSwings: SwingsState | null = null,
): StrategyEvent {
  return {
    kind: 'bar',
    bar: hourBar(index, close),
    regimes: { market: regime, btc: regime },
    btcSwings,
    account: { ...FLAT, ...account },
  };
}

/**
 * Closes where the fast average crosses above the slow one at bar 5 (fast 102 over slow 101) and
 * below it at bar 7 (fast 97 under slow 99.5).
 */
export const CROSS_CLOSES = [100, 100, 100, 100, 100, 104, 104, 90] as const;
