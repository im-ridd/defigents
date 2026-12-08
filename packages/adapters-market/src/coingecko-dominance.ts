import { decimal, divideDecimals, type MarketMetric, type MarketMetricsProvider } from '@defigents/core';
import type { HttpClient } from '@defigents/providers';
import { z } from 'zod';
import { DecimalNumber, figure, readJson } from './shared.ts';

/** CoinGecko's figures of the whole market, on its public API (no key: one call an hour). */
export const COINGECKO_GLOBAL_URL = 'https://api.coingecko.com/api/v3/global';

const Answer = z.object({
  data: z.object({
    // Percent of the whole market cap (stablecoins included), by coin.
    market_cap_percentage: z.object({ btc: z.number().gt(0).lt(100).pipe(DecimalNumber) }),
    updated_at: z.number().int().positive(),
  }),
});

export interface CoinGeckoDominanceOptions {
  readonly http: HttpClient;
}

/**
 * Bitcoin's share of the whole crypto market cap, from CoinGecko: rising when money leaves the
 * other coins for BTC (or for stablecoins), falling when it goes the other way. Only today's
 * figure: the comparisons build up from the hourly readings.
 */
export class CoinGeckoDominance implements MarketMetricsProvider {
  readonly id = 'coingecko-dominance';
  readonly #http: HttpClient;

  constructor(options: CoinGeckoDominanceOptions) {
    this.#http = options.http;
  }

  async metrics(): Promise<readonly MarketMetric[]> {
    const { data } = await readJson(this.#http, COINGECKO_GLOBAL_URL, Answer, 'global market');
    const share = divideDecimals(data.market_cap_percentage.btc, decimal('100'), 8);
    return share === undefined ? [] : [figure('coingecko', 'dominance', 'BTC', share, data.updated_at * 1000)];
  }
}
