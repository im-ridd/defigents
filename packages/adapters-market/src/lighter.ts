import { scopeNamer, type MarketMetric, type MarketMetricsProvider, type MarketScope } from '@defigents/core';
import { systemClock, type Clock, type HttpClient } from '@defigents/providers';
import { z } from 'zod';
import { DecimalNumber, figure, perHour, readJson, rowsOf } from './shared.ts';

export const LIGHTER_FUNDING_URL = 'https://mainnet.zklighter.elliot.ai/api/v1/funding-rates';
/** Lighter states every rate for 8 hours, its own (paid hourly) and the other venues' it lists. */
export const LIGHTER_RATE_HOURS = 8;

const Answer = z.object({ funding_rates: z.array(z.unknown()) });
const Rate = z.object({ exchange: z.string(), symbol: z.string(), rate: DecimalNumber });
/** The shape of the funding answer, for whoever reads the rates with the quotes. */
export const LighterRates = { answer: Answer, row: Rate };

export interface LighterOptions {
  readonly http: HttpClient;
  readonly clock?: Clock | undefined;
}

/**
 * Lighter's perpetuals (SM-2h), a DEX: its funding per hour, one public call. The answer lists
 * other venues' rates too; those are read from the venues themselves.
 */
export class LighterFunding implements MarketMetricsProvider {
  readonly id = 'lighter-funding';
  readonly #http: HttpClient;
  readonly #clock: Clock;

  constructor(options: LighterOptions) {
    this.#http = options.http;
    this.#clock = options.clock ?? systemClock;
  }

  async metrics(scope?: MarketScope): Promise<readonly MarketMetric[]> {
    const name = scopeNamer(scope);
    const answer = await readJson(this.#http, LIGHTER_FUNDING_URL, Answer, 'funding rates');
    const at = this.#clock.now();
    return rowsOf(answer.funding_rates, Rate, this.#http.service, 'funding rates').flatMap((r) => {
      const coin = r.exchange === 'lighter' ? name(r.symbol) : undefined;
      const hourly = perHour(r.rate, LIGHTER_RATE_HOURS);
      return coin === undefined || hourly === undefined ? [] : [figure('lighter', 'funding', coin, hourly, at)];
    });
  }
}
