import type { DecimalString, MarketMetric, MarketMetricKind, MarketMetricsProvider } from '@defigents/core';
import { ProviderError, type HttpClient } from '@defigents/providers';
import { z } from 'zod';
import { DecimalText, EpochMs, figure, MARKET_MAJORS, readJson } from './shared.ts';

export const BINANCE_FUTURES_DATA_URL = 'https://fapi.binance.com/futures/data';
/** Hours read each time: a day back, so the 24-hour change is there from the first reading. */
const HOURS = 25;

/** Each statistic: its endpoint, the field read, and the metric it is. */
const STATISTICS: readonly { path: string; field: string; metric: MarketMetricKind }[] = [
  { path: 'topLongShortAccountRatio', field: 'longAccount', metric: 'top-trader-long-share' },
  { path: 'globalLongShortAccountRatio', field: 'longAccount', metric: 'account-long-share' },
  { path: 'takerlongshortRatio', field: 'buySellRatio', metric: 'taker-buy-sell-ratio' },
  { path: 'openInterestHist', field: 'sumOpenInterestValue', metric: 'open-interest' },
];

const Rows = z.array(z.looseObject({ timestamp: EpochMs }));

export interface BinanceFuturesOptions {
  readonly http: HttpClient;
}

/**
 * The crowd on Binance futures (ADR 0034), the largest derivatives venue, for the majors: share of
 * the top traders' accounts that are long, share of all accounts, taker buy over sell, and open
 * interest. Public data without a key, hourly, the last day of it.
 */
export class BinanceFutures implements MarketMetricsProvider {
  readonly id = 'binance-futures';
  readonly #http: HttpClient;

  constructor(options: BinanceFuturesOptions) {
    this.#http = options.http;
  }

  async metrics(): Promise<readonly MarketMetric[]> {
    const out: MarketMetric[] = [];
    for (const coin of MARKET_MAJORS) {
      for (const { path, field, metric } of STATISTICS) {
        const url = `${BINANCE_FUTURES_DATA_URL}/${path}?symbol=${coin}USDT&period=1h&limit=${String(HOURS)}`;
        const rows = await readJson(this.#http, url, Rows, path);
        out.push(...rows.map((row) => figure('binance', metric, coin, this.#valueOf(row, field, path), row.timestamp)));
      }
    }
    return out;
  }

  #valueOf(row: Readonly<Record<string, unknown>>, field: string, path: string): DecimalString {
    const value = DecimalText.safeParse(row[field]);
    if (!value.success) throw new ProviderError(this.#http.service, 'invalid-response', `invalid ${path}`);
    return value.data;
  }
}
