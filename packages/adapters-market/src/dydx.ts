import {
  multiplyDecimals,
  scopeNamer,
  type MarketMetric,
  type MarketMetricsProvider,
  type MarketScope,
} from '@defigents/core';
import { ProviderError, systemClock, type Clock, type HttpClient } from '@defigents/providers';
import { z } from 'zod';
import { DecimalText, figure, readJson, rowsOf } from './shared.ts';

export const DYDX_MARKETS_URL = 'https://indexer.dydx.trade/v4/perpetualMarkets';

const Answer = z.object({ markets: z.record(z.string(), z.unknown()) });
const Market = z.object({
  ticker: z.string(),
  status: z.string(),
  /** The rate of the next hourly funding. */
  nextFundingRate: DecimalText,
  /** In coins. */
  openInterest: DecimalText,
  oraclePrice: DecimalText,
});
const USD_PERP = /^([A-Z0-9]+)-USD$/;

export interface DydxOptions {
  readonly http: HttpClient;
  readonly clock?: Clock | undefined;
}

/**
 * dYdX's perpetuals (SM-2h), public indexer without a key, one call: funding (paid every hour) and
 * open interest in USD at the oracle price.
 */
export class DydxMarket implements MarketMetricsProvider {
  readonly id = 'dydx-market';
  readonly #http: HttpClient;
  readonly #clock: Clock;

  constructor(options: DydxOptions) {
    this.#http = options.http;
    this.#clock = options.clock ?? systemClock;
  }

  async metrics(scope?: MarketScope): Promise<readonly MarketMetric[]> {
    const name = scopeNamer(scope);
    const answer = await readJson(this.#http, DYDX_MARKETS_URL, Answer, 'markets');
    const markets = Object.values(answer.markets);
    if (markets.length === 0) throw new ProviderError(this.#http.service, 'invalid-response', 'no markets');
    const at = this.#clock.now();
    return rowsOf(markets, Market, this.#http.service, 'markets').flatMap((m) => {
      const base = USD_PERP.exec(m.ticker)?.[1];
      const coin = base === undefined || m.status !== 'ACTIVE' ? undefined : name(base);
      if (coin === undefined) return [];
      return [
        figure('dydx', 'funding', coin, m.nextFundingRate, at),
        figure('dydx', 'open-interest', coin, multiplyDecimals(m.openInterest, m.oraclePrice), at),
      ];
    });
  }
}
