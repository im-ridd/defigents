import { WHOLE_MARKET, type MarketMetric, type MarketMetricsProvider } from '@defigents/core';
import type { HttpClient } from '@defigents/providers';
import { z } from 'zod';
import { DecimalText, figure, readJson } from './shared.ts';

/** A month of daily readings: the 30-day comparison is there from the first one. */
export const FEAR_GREED_URL = 'https://api.alternative.me/fng/?limit=31';

const Answer = z.object({
  data: z.array(z.object({ value: DecimalText, timestamp: z.string().regex(/^\d+$/).transform(Number) })),
});

export interface FearGreedOptions {
  readonly http: HttpClient;
}

/** The Crypto Fear & Greed Index of alternative.me (ADR 0034): one figure a day, 0 to 100. */
export class FearGreedIndex implements MarketMetricsProvider {
  readonly id = 'alternative-me-fear-greed';
  readonly #http: HttpClient;

  constructor(options: FearGreedOptions) {
    this.#http = options.http;
  }

  async metrics(): Promise<readonly MarketMetric[]> {
    const answer = await readJson(this.#http, FEAR_GREED_URL, Answer, 'fear and greed');
    return answer.data.map((day) =>
      figure('alternative.me', 'fear-greed', WHOLE_MARKET, day.value, day.timestamp * 1000),
    );
  }
}
