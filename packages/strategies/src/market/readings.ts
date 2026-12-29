import { regimeAt, type RegimePoint } from '@defigents/core';
import type { MarketReadings } from '../conditions/condition.ts';
import type { BtcSwings } from './btc-swings.ts';

/** What the daily candles of a market and of Bitcoin told, day after day. */
export interface DailyReadings {
  readonly regimes: { readonly market: readonly RegimePoint[]; readonly btc: readonly RegimePoint[] };
  readonly btcSwings: BtcSwings;
}

/** What was known at `time` (ms), for the strategy step: the same in backtest, paper and live. */
export function readingsAt({ regimes, btcSwings }: DailyReadings, time: number): MarketReadings {
  return {
    regimes: { market: regimeAt(regimes.market, time), btc: regimeAt(regimes.btc, time) },
    btcSwings: btcSwings.at(time)?.state ?? null,
  };
}
