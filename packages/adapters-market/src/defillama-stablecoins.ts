import { sumDecimals, WHOLE_MARKET, type MarketMetric, type MarketMetricsProvider } from '@defigents/core';
import type { HttpClient } from '@defigents/providers';
import { z } from 'zod';
import { DecimalNumber, figure, readJson } from './shared.ts';

export const DEFILLAMA_STABLECOINS_URL = 'https://stablecoins.llama.fi/stablecoincharts/all';
/** Days kept from the whole history: a month, for the 30-day change. */
const DAYS = 31;

const Answer = z.array(
  z.object({
    date: z.union([z.number().int(), z.string().regex(/^\d+$/).transform(Number)]),
    // USD value of every peg (dollar, euro, ...), each counted at its own rate.
    totalCirculatingUSD: z.record(z.string(), DecimalNumber),
  }),
);

export interface DefiLlamaStablecoinsOptions {
  readonly http: HttpClient;
}

/**
 * Stablecoins in circulation, from DefiLlama (ADR 0034): the dry powder of the market, in USD,
 * daily, the last month of it. Growing supply is money arriving; shrinking, money leaving.
 */
export class DefiLlamaStablecoins implements MarketMetricsProvider {
  readonly id = 'defillama-stablecoins';
  readonly #http: HttpClient;

  constructor(options: DefiLlamaStablecoinsOptions) {
    this.#http = options.http;
  }

  async metrics(): Promise<readonly MarketMetric[]> {
    const days = await readJson(this.#http, DEFILLAMA_STABLECOINS_URL, Answer, 'stablecoin chart');
    return days
      .slice(-DAYS)
      .map((day) =>
        figure(
          'defillama',
          'stablecoin-supply',
          WHOLE_MARKET,
          sumDecimals(Object.values(day.totalCirculatingUSD)),
          day.date * 1000,
        ),
      );
  }
}
