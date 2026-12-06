import {
  multiplyDecimals,
  scopeNamer,
  type DecimalString,
  type MarketMetric,
  type MarketMetricKind,
  type MarketMetricsProvider,
  type MarketScope,
} from '@defigents/core';
import { ProviderError, type HttpClient } from '@defigents/providers';
import { z } from 'zod';
import { DecimalText, EpochMs, figure, MARKET_MAJORS, readJson, rowsOf } from './shared.ts';

export const BINANCE_FUTURES_DATA_URL = 'https://fapi.binance.com/futures/data';
export const BINANCE_FUTURES_API_URL = 'https://fapi.binance.com/fapi/v1';
/** Hours read each time: a day back, so the 24-hour change is there from the first reading. */
const HOURS = 25;

/** Each statistic: its endpoint, the field read, and the metric it is. */
const STATISTICS: readonly { path: string; field: string; metric: MarketMetricKind }[] = [
  { path: 'topLongShortAccountRatio', field: 'longAccount', metric: 'top-trader-long-share' },
  { path: 'globalLongShortAccountRatio', field: 'longAccount', metric: 'account-long-share' },
  { path: 'takerlongshortRatio', field: 'buySellRatio', metric: 'taker-buy-sell-ratio' },
];

const Rows = z.array(z.looseObject({ timestamp: EpochMs }));
const Marks = z.array(z.unknown());
const Mark = z.object({ symbol: z.string(), markPrice: DecimalText });
const OpenInterest = z.object({ openInterest: DecimalText, time: EpochMs });
/** A perpetual paid in USDT: `BTCUSDT`, `1000PEPEUSDT` (not the dated futures, `BTCUSDT_261225`). */
const USDT_PERP = /^([A-Z0-9]+)USDT$/;

export interface BinanceFuturesOptions {
  readonly http: HttpClient;
}

/**
 * The crowd on Binance futures (ADR 0034), the largest derivatives venue, for the majors: share of
 * the top traders' accounts that are long, share of all accounts, and taker buy over sell. Public
 * data without a key, hourly, the last day of it. Open interest: `BinanceOpenInterest`.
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

/**
 * Open interest on Binance futures in USD (SM-2h): the mark price of every perpetual in one call,
 * then the open interest of each coin read, one call each (weight 1). Without a scope, the majors.
 */
export class BinanceOpenInterest implements MarketMetricsProvider {
  readonly id = 'binance-open-interest';
  readonly #http: HttpClient;

  constructor(options: BinanceFuturesOptions) {
    this.#http = options.http;
  }

  async metrics(scope?: MarketScope): Promise<readonly MarketMetric[]> {
    const name = scopeNamer(scope ?? { coins: MARKET_MAJORS });
    const marks = rowsOf(
      await readJson(this.#http, `${BINANCE_FUTURES_API_URL}/premiumIndex`, Marks, 'mark prices'),
      Mark,
      this.#http.service,
      'mark prices',
    );
    const out: MarketMetric[] = [];
    for (const { symbol, markPrice } of marks) {
      const base = USDT_PERP.exec(symbol)?.[1];
      const coin = base === undefined ? undefined : name(base);
      if (coin === undefined) continue;
      const url = `${BINANCE_FUTURES_API_URL}/openInterest?symbol=${symbol}`;
      const { openInterest, time } = await readJson(this.#http, url, OpenInterest, 'open interest');
      out.push(figure('binance', 'open-interest', coin, multiplyDecimals(openInterest, markPrice), time));
    }
    return out;
  }
}
