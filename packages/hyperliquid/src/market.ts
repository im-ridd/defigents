import {
  addDecimals,
  compareDecimals,
  decimal,
  divideDecimals,
  multiplyDecimals,
  type DecimalString,
  type MarketMetric,
  type MarketMetricKind,
  type MarketMetricsProvider,
} from '@defigents/core';
import { systemClock, type Clock } from '@defigents/providers';
import type { HyperliquidApi, RawCoinCtx, RawPredictedFundings } from './api.ts';

/** Coins described: the most traded, where the market's attention is. */
export const MARKET_COINS = 40;
const PLACES = 12;
const MINUS_ONE = decimal('-1');
/** Hyperliquid's names of the other venues in predictedFundings. */
const OTHER_VENUES: Readonly<Record<string, string>> = { BinPerp: 'binance', BybitPerp: 'bybit' };

export interface HyperliquidMarketOptions {
  readonly id: string;
  readonly api: HyperliquidApi;
  readonly clock?: Clock | undefined;
}

function priceChange(ctx: RawCoinCtx['ctx']): DecimalString | undefined {
  const ratio = divideDecimals(ctx.markPx, ctx.prevDayPx, PLACES);
  return ratio === undefined ? undefined : addDecimals(ratio, MINUS_ONE);
}

/**
 * Market context from Hyperliquid (ADR 0034): price, 24-hour change, hourly funding, open interest
 * and volume of the most traded perps, and the funding Binance and Bybit are expected to pay on the
 * same coins (per hour, to compare). Two calls of weight 20.
 */
export class HyperliquidMarket implements MarketMetricsProvider {
  readonly id: string;
  readonly #api: HyperliquidApi;
  readonly #clock: Clock;

  constructor(options: HyperliquidMarketOptions) {
    this.id = options.id;
    this.#api = options.api;
    this.#clock = options.clock ?? systemClock;
  }

  async metrics(): Promise<readonly MarketMetric[]> {
    const contexts = await this.#api.marketContexts();
    const fundings = await this.#api.predictedFundings();
    const at = new Date(this.#clock.now());
    const coins = contexts.toSorted((a, b) => compareDecimals(b.ctx.dayNtlVlm, a.ctx.dayNtlVlm)).slice(0, MARKET_COINS);
    const figure = (venue: string, metric: MarketMetricKind, subject: string, value: DecimalString): MarketMetric => ({
      venue,
      metric,
      subject,
      value,
      at,
    });
    const own = coins.flatMap(({ coin, ctx }) => {
      const change = priceChange(ctx);
      return [
        figure('hyperliquid', 'price', coin, ctx.markPx),
        ...(change === undefined ? [] : [figure('hyperliquid', 'price-change-24h', coin, change)]),
        figure('hyperliquid', 'funding', coin, ctx.funding),
        figure('hyperliquid', 'open-interest', coin, multiplyDecimals(ctx.openInterest, ctx.markPx)),
        figure('hyperliquid', 'volume-24h', coin, ctx.dayNtlVlm),
      ];
    });
    return [...own, ...otherFundings(fundings, new Set(coins.map((c) => c.coin))).map((f) => ({ ...f, at }))];
  }
}

/** Binance and Bybit funding of the coins described, per hour. */
function otherFundings(fundings: RawPredictedFundings, coins: ReadonlySet<string>): Omit<MarketMetric, 'at'>[] {
  return fundings.flatMap(([coin, venues]) => {
    if (!coins.has(coin)) return [];
    return venues.flatMap(([name, funding]) => {
      const venue = OTHER_VENUES[name];
      if (venue === undefined || funding === null) return [];
      const hours = decimal(String(funding.fundingIntervalHours ?? 8));
      const hourly = divideDecimals(funding.fundingRate, hours, PLACES);
      return hourly === undefined ? [] : [{ venue, metric: 'funding' as const, subject: coin, value: hourly }];
    });
  });
}
