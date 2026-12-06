import type { MarketMetric, MarketMetricsProvider } from '@defigents/core';
import { ProviderError, type HttpClient } from '@defigents/providers';
import { z } from 'zod';
import { DecimalText, EpochMs, figure, MARKET_MAJORS, readJson } from './shared.ts';

export const BYBIT_ACCOUNT_RATIO_URL = 'https://api.bybit.com/v5/market/account-ratio';
const HOURS = 25;
/** Bybit's "too many visits" code, sent with HTTP 200. */
const RATE_LIMITED = 10006;

/** The code first: on an error the result is empty. */
const Answer = z.object({ retCode: z.number().int(), result: z.unknown() });
const Result = z.object({ list: z.array(z.object({ buyRatio: DecimalText, timestamp: EpochMs })) });

export interface BybitOptions {
  readonly http: HttpClient;
}

/**
 * The crowd on Bybit (ADR 0034): share of the accounts long on the majors' linear perps, hourly,
 * the last day of it. Public data without a key.
 */
export class BybitAccountRatio implements MarketMetricsProvider {
  readonly id = 'bybit-account-ratio';
  readonly #http: HttpClient;

  constructor(options: BybitOptions) {
    this.#http = options.http;
  }

  async metrics(): Promise<readonly MarketMetric[]> {
    const out: MarketMetric[] = [];
    for (const coin of MARKET_MAJORS) {
      const url = `${BYBIT_ACCOUNT_RATIO_URL}?category=linear&symbol=${coin}USDT&period=1h&limit=${String(HOURS)}`;
      const answer = await readJson(this.#http, url, Answer, 'account ratio');
      if (answer.retCode === RATE_LIMITED)
        throw new ProviderError(this.#http.service, 'rate-limited', 'too many visits');
      if (answer.retCode !== 0)
        throw new ProviderError(this.#http.service, 'rejected', `code ${String(answer.retCode)}`);
      const result = Result.safeParse(answer.result);
      if (!result.success) throw new ProviderError(this.#http.service, 'invalid-response', 'invalid account ratio');
      out.push(
        ...result.data.list.map((row) => figure('bybit', 'account-long-share', coin, row.buyRatio, row.timestamp)),
      );
    }
    return out;
  }
}
