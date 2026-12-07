import { scopeNamer, type MarketMetric, type MarketMetricsProvider, type MarketScope } from '@defigents/core';
import { ProviderError, type HttpClient } from '@defigents/providers';
import { z } from 'zod';
import { DecimalText, EpochMs, figure, MARKET_MAJORS, readJson, rowsOf } from './shared.ts';

export const BYBIT_ACCOUNT_RATIO_URL = 'https://api.bybit.com/v5/market/account-ratio';
export const BYBIT_TICKERS_URL = 'https://api.bybit.com/v5/market/tickers?category=linear';
const HOURS = 25;
/** Bybit's "too many visits" code, sent with HTTP 200. */
const RATE_LIMITED = 10006;

/** The code first: on an error the result is empty. */
const Answer = z.object({ retCode: z.number().int(), result: z.unknown(), time: EpochMs.optional() });
const Result = z.object({ list: z.array(z.object({ buyRatio: DecimalText, timestamp: EpochMs })) });
const Tickers = z.object({ list: z.array(z.unknown()) });
const Ticker = z.object({ symbol: z.string(), openInterestValue: DecimalText });
/** A perpetual paid in USDT: `BTCUSDT`, `1000PEPEUSDT` (not the dated futures, `BTCUSDT-26DEC26`). */
const USDT_PERP = /^([A-Z0-9]+)USDT$/;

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
      const result = Result.safeParse((await bybitAnswer(this.#http, url, 'account ratio')).result);
      if (!result.success) throw new ProviderError(this.#http.service, 'invalid-response', 'invalid account ratio');
      out.push(
        ...result.data.list.map((row) => figure('bybit', 'account-long-share', coin, row.buyRatio, row.timestamp)),
      );
    }
    return out;
  }
}

/** A Bybit answer, its code checked: a rate limit or a rejection comes with HTTP 200. */
async function bybitAnswer(http: HttpClient, url: string, what: string): Promise<z.infer<typeof Answer>> {
  const answer = await readJson(http, url, Answer, what);
  if (answer.retCode === RATE_LIMITED) throw new ProviderError(http.service, 'rate-limited', 'too many visits');
  if (answer.retCode !== 0) throw new ProviderError(http.service, 'rejected', `code ${String(answer.retCode)}`);
  return answer;
}

/** The symbols of Bybit's linear perpetuals paid in USDT (`BTCUSDT`, `1000PEPEUSDT`). */
export async function bybitUsdtPerps(http: HttpClient): Promise<string[]> {
  const tickers = Tickers.safeParse((await bybitAnswer(http, BYBIT_TICKERS_URL, 'tickers')).result);
  if (!tickers.success) throw new ProviderError(http.service, 'invalid-response', 'invalid tickers');
  return rowsOf(tickers.data.list, z.object({ symbol: z.string() }), http.service, 'tickers')
    .map((t) => t.symbol)
    .filter((symbol) => USDT_PERP.test(symbol));
}

/**
 * Open interest of Bybit's linear perpetuals in USD (SM-2h), all in one public call; Bybit's
 * funding already comes from Hyperliquid's comparison of venues.
 */
export class BybitOpenInterest implements MarketMetricsProvider {
  readonly id = 'bybit-open-interest';
  readonly #http: HttpClient;

  constructor(options: BybitOptions) {
    this.#http = options.http;
  }

  async metrics(scope?: MarketScope): Promise<readonly MarketMetric[]> {
    const name = scopeNamer(scope);
    const answer = await bybitAnswer(this.#http, BYBIT_TICKERS_URL, 'tickers');
    const tickers = Tickers.safeParse(answer.result);
    if (!tickers.success || answer.time === undefined) {
      throw new ProviderError(this.#http.service, 'invalid-response', 'invalid tickers');
    }
    const at = answer.time;
    return rowsOf(tickers.data.list, Ticker, this.#http.service, 'tickers').flatMap((t) => {
      const base = USDT_PERP.exec(t.symbol)?.[1];
      const coin = base === undefined ? undefined : name(base);
      return coin === undefined ? [] : [figure('bybit', 'open-interest', coin, t.openInterestValue, at)];
    });
  }
}
