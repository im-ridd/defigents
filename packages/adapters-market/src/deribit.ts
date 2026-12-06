import type { MarketMetric, MarketMetricsProvider } from '@defigents/core';
import { systemClock, type Clock, type HttpClient } from '@defigents/providers';
import { z } from 'zod';
import { DecimalNumber, figure, readJson } from './shared.ts';

export const DERIBIT_DVOL_URL = 'https://www.deribit.com/api/v2/public/get_volatility_index_data';
/** The coins with a volatility index. */
const CURRENCIES = ['BTC', 'ETH'] as const;
const HOUR_MS = 3_600_000;
const HOURS = 25;

/** [time ms, open, high, low, close] per hour. */
const Answer = z.object({
  result: z.object({
    data: z.array(z.tuple([z.number().int(), z.number(), z.number(), z.number(), DecimalNumber])),
  }),
});

export interface DeribitOptions {
  readonly http: HttpClient;
  readonly clock?: Clock | undefined;
}

/**
 * Deribit's volatility index (DVOL, ADR 0034): the implied volatility of BTC and ETH options over
 * the next 30 days, annualised, hourly, the last day of it. How much movement the options expect.
 */
export class DeribitVolatility implements MarketMetricsProvider {
  readonly id = 'deribit-dvol';
  readonly #http: HttpClient;
  readonly #clock: Clock;

  constructor(options: DeribitOptions) {
    this.#http = options.http;
    this.#clock = options.clock ?? systemClock;
  }

  async metrics(): Promise<readonly MarketMetric[]> {
    // Whole hours, so the same hour asks the same question.
    const end = Math.floor(this.#clock.now() / HOUR_MS) * HOUR_MS;
    const start = end - HOURS * HOUR_MS;
    const out: MarketMetric[] = [];
    for (const currency of CURRENCIES) {
      const url = `${DERIBIT_DVOL_URL}?currency=${currency}&resolution=3600&start_timestamp=${String(start)}&end_timestamp=${String(end)}`;
      const answer = await readJson(this.#http, url, Answer, 'volatility index');
      out.push(
        ...answer.result.data.map(([at, , , , close]) => figure('deribit', 'implied-volatility', currency, close, at)),
      );
    }
    return out;
  }
}
