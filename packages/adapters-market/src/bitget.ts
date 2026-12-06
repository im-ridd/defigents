import {
  multiplyDecimals,
  scopeNamer,
  type MarketMetric,
  type MarketMetricsProvider,
  type MarketScope,
} from '@defigents/core';
import { ProviderError, type HttpClient } from '@defigents/providers';
import { z } from 'zod';
import { DecimalText, EpochMs, figure, perHour, readJson, rowsOf } from './shared.ts';

export const BITGET_MIX_URL = 'https://api.bitget.com/api/v2/mix/market';
const PRODUCT = 'productType=USDT-FUTURES';
const SUCCESS = '00000';
/** Bitget's "too many requests" code. */
const RATE_LIMITED = '429';
/** The usual interval, for a contract that does not say. */
const DEFAULT_HOURS = 8;

const Answer = z.object({ code: z.string(), data: z.array(z.unknown()) });
const Ticker = z.object({
  symbol: z.string(),
  fundingRate: DecimalText,
  holdingAmount: DecimalText,
  markPrice: DecimalText,
  ts: EpochMs,
});
const Contract = z.object({ symbol: z.string(), fundInterval: z.string().regex(/^\d+$/).transform(Number) });
const USDT_PERP = /^([A-Z0-9]+)USDT$/;

export interface BitgetOptions {
  readonly http: HttpClient;
}

/**
 * Bitget's USDT perpetuals (SM-2h), public data without a key: funding per hour (each contract has
 * its interval) and open interest in USD (contracts held times the mark price). Two calls.
 */
export class BitgetMarket implements MarketMetricsProvider {
  readonly id = 'bitget-market';
  readonly #http: HttpClient;

  constructor(options: BitgetOptions) {
    this.#http = options.http;
  }

  async metrics(scope?: MarketScope): Promise<readonly MarketMetric[]> {
    const name = scopeNamer(scope);
    const tickers = rowsOf(await this.#data('tickers', 'tickers'), Ticker, this.#http.service, 'tickers');
    const contracts = rowsOf(await this.#data('contracts', 'contracts'), Contract, this.#http.service, 'contracts');
    const hours = new Map(contracts.map((c) => [c.symbol, c.fundInterval]));
    return tickers.flatMap((t) => {
      const base = USDT_PERP.exec(t.symbol)?.[1];
      const coin = base === undefined ? undefined : name(base);
      if (coin === undefined) return [];
      const hourly = perHour(t.fundingRate, hours.get(t.symbol) ?? DEFAULT_HOURS);
      return [
        ...(hourly === undefined ? [] : [figure('bitget', 'funding', coin, hourly, t.ts)]),
        figure('bitget', 'open-interest', coin, multiplyDecimals(t.holdingAmount, t.markPrice), t.ts),
      ];
    });
  }

  async #data(path: string, what: string): Promise<readonly unknown[]> {
    const answer = await readJson(this.#http, `${BITGET_MIX_URL}/${path}?${PRODUCT}`, Answer, what);
    if (answer.code === RATE_LIMITED) throw new ProviderError(this.#http.service, 'rate-limited', 'too many requests');
    if (answer.code !== SUCCESS) throw new ProviderError(this.#http.service, 'rejected', `code ${answer.code}`);
    return answer.data;
  }
}
