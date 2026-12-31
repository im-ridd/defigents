import { decimal, divideDecimals, WHOLE_MARKET, type MarketMetric, type MarketMetricsProvider } from '@defigents/core';
import type { HttpClient } from '@defigents/providers';
import { z } from 'zod';
import { DecimalNumber, figure, readJson } from './shared.ts';

/** CoinGecko's figures of the whole market, on its public API (no key: one call an hour). */
export const COINGECKO_GLOBAL_URL = 'https://api.coingecko.com/api/v3/global';

const Usd = z.object({ usd: z.number().positive().pipe(DecimalNumber) });

const Answer = z.object({
  data: z.object({
    // Percent of the whole market cap (stablecoins included), by coin.
    market_cap_percentage: z.object({ btc: z.number().gt(0).lt(100).pipe(DecimalNumber) }),
    total_market_cap: Usd,
    total_volume: Usd,
    // In percent.
    market_cap_change_percentage_24h_usd: DecimalNumber,
    updated_at: z.number().int().positive(),
  }),
});

const HUNDRED = decimal('100');
const PLACES = 8;

export interface CoinGeckoGlobalOptions {
  readonly http: HttpClient;
}

/**
 * The whole crypto market from CoinGecko: its value with the change in a day, what was traded in
 * 24 hours, and bitcoin's share, which rises when money leaves the other coins for BTC (or for
 * stablecoins). Only today's figures: the longer comparisons build up from the hourly readings.
 */
export class CoinGeckoGlobal implements MarketMetricsProvider {
  readonly id = 'coingecko-global';
  readonly #http: HttpClient;

  constructor(options: CoinGeckoGlobalOptions) {
    this.#http = options.http;
  }

  async metrics(): Promise<readonly MarketMetric[]> {
    const { data } = await readJson(this.#http, COINGECKO_GLOBAL_URL, Answer, 'global market');
    const at = data.updated_at * 1000;
    const share = divideDecimals(data.market_cap_percentage.btc, HUNDRED, PLACES);
    const change = divideDecimals(data.market_cap_change_percentage_24h_usd, HUNDRED, PLACES);
    return [
      figure('coingecko', 'market-cap', WHOLE_MARKET, data.total_market_cap.usd, at),
      figure('coingecko', 'volume-24h', WHOLE_MARKET, data.total_volume.usd, at),
      ...(change === undefined ? [] : [figure('coingecko', 'market-cap-change-24h', WHOLE_MARKET, change, at)]),
      ...(share === undefined ? [] : [figure('coingecko', 'dominance', 'BTC', share, at)]),
    ];
  }
}
