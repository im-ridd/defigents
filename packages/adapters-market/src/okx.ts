import {
  addDecimals,
  decimal,
  divideDecimals,
  scopeNamer,
  type DecimalString,
  type MarketMetric,
  type MarketMetricsProvider,
  type MarketScope,
} from '@defigents/core';
import { ProviderError, type HttpClient } from '@defigents/providers';
import { z } from 'zod';
import { DecimalText, EpochMs, figure, hoursBetween, MARKET_MAJORS, perHour, readJson, rowsOf } from './shared.ts';

export const OKX_API_URL = 'https://www.okx.com/api/v5';
/** OKX's "too many requests" code, sent with HTTP 200 or 429. */
const RATE_LIMITED = '50011';
const SHARE_PLACES = 4;
const ONE = decimal('1');

const Answer = z.object({ code: z.string(), data: z.array(z.unknown()) });
const Funding = z.object({
  instId: z.string(),
  fundingRate: DecimalText,
  fundingTime: EpochMs,
  prevFundingTime: EpochMs,
  ts: EpochMs,
});
const OpenInterest = z.object({ instId: z.string(), oiUsd: DecimalText, ts: EpochMs });
/** [time, long accounts over short accounts]. */
const AccountRatio = z.tuple([EpochMs, DecimalText]);
/** [time, taker sell volume, taker buy volume]. */
const TakerVolume = z.tuple([EpochMs, DecimalText, DecimalText]);

/** The base of a perpetual swap: `BTC-USDT-SWAP` → BTC; `BTC-USD-SWAP` (paid in BTC) too. */
const SWAP = /^([A-Z0-9]+)-(?:USDT|USDC|USD)-SWAP$/;
/** The swaps whose funding is read: the ones paid in USDT, as on the other venues. */
const USDT_SWAP = /^([A-Z0-9]+)-USDT-SWAP$/;

/** The rows of one of OKX's public answers; its error codes as provider errors. */
export async function okxData(http: HttpClient, path: string, what: string): Promise<readonly unknown[]> {
  const answer = await readJson(http, `${OKX_API_URL}/${path}`, Answer, what);
  if (answer.code === RATE_LIMITED) throw new ProviderError(http.service, 'rate-limited', 'too many requests');
  if (answer.code !== '0') throw new ProviderError(http.service, 'rejected', `code ${answer.code}`);
  return answer.data;
}

export interface OkxOptions {
  readonly http: HttpClient;
}

/**
 * OKX's perpetual swaps (SM-2h), public data without a key: the funding of every swap paid in USDT
 * (per hour, from its own interval), the open interest of every swap in USD (the coin-margined ones
 * added), and for the majors the share of accounts long and the taker buy over sell volume of the
 * last hour. Two calls for every coin, two for each major.
 */
export class OkxMarket implements MarketMetricsProvider {
  readonly id = 'okx-market';
  readonly #http: HttpClient;

  constructor(options: OkxOptions) {
    this.#http = options.http;
  }

  async metrics(scope?: MarketScope): Promise<readonly MarketMetric[]> {
    const name = scopeNamer(scope);
    const majors = MARKET_MAJORS.filter((coin) => name(coin) !== undefined);
    return [...(await this.#funding(name)), ...(await this.#openInterest(name)), ...(await this.#crowd(majors, name))];
  }

  #data(path: string, what: string): Promise<readonly unknown[]> {
    return okxData(this.#http, path, what);
  }

  async #funding(name: (base: string) => string | undefined): Promise<MarketMetric[]> {
    const rows = rowsOf(
      await this.#data('public/funding-rate?instId=ANY', 'funding'),
      Funding,
      this.#http.service,
      'funding',
    );
    return rows.flatMap((row) => {
      const base = USDT_SWAP.exec(row.instId)?.[1];
      const coin = base === undefined ? undefined : name(base);
      const hours = hoursBetween(row.prevFundingTime, row.fundingTime);
      const hourly = hours === undefined ? undefined : perHour(row.fundingRate, hours);
      return coin === undefined || hourly === undefined ? [] : [figure('okx', 'funding', coin, hourly, row.ts)];
    });
  }

  async #openInterest(name: (base: string) => string | undefined): Promise<MarketMetric[]> {
    const rows = rowsOf(
      await this.#data('public/open-interest?instType=SWAP', 'open interest'),
      OpenInterest,
      this.#http.service,
      'open interest',
    );
    // A coin's swaps in USDT, USDC and USD added up.
    const byCoin = new Map<string, { usd: DecimalString; at: number }>();
    for (const row of rows) {
      const base = SWAP.exec(row.instId)?.[1];
      const coin = base === undefined ? undefined : name(base);
      if (coin === undefined) continue;
      const before = byCoin.get(coin);
      byCoin.set(coin, {
        usd: before ? addDecimals(before.usd, row.oiUsd) : row.oiUsd,
        at: Math.max(before?.at ?? 0, row.ts),
      });
    }
    return [...byCoin].map(([coin, { usd, at }]) => figure('okx', 'open-interest', coin, usd, at));
  }

  async #crowd(majors: readonly string[], name: (base: string) => string | undefined): Promise<MarketMetric[]> {
    const out: MarketMetric[] = [];
    for (const major of majors) {
      const coin = name(major) ?? major;
      const ratios = rowsOf(
        await this.#data(`rubik/stat/contracts/long-short-account-ratio?ccy=${major}&period=1H`, 'account ratio'),
        AccountRatio,
        this.#http.service,
        'account ratio',
      );
      const [at, ratio] = ratios[0] ?? [];
      // Long over short accounts r: the long share is r / (1 + r).
      const share = ratio === undefined ? undefined : divideDecimals(ratio, addDecimals(ratio, ONE), SHARE_PLACES);
      if (at !== undefined && share !== undefined) out.push(figure('okx', 'account-long-share', coin, share, at));
      const volumes = rowsOf(
        await this.#data(`rubik/stat/taker-volume?ccy=${major}&instType=CONTRACTS&period=1H`, 'taker volume'),
        TakerVolume,
        this.#http.service,
        'taker volume',
      );
      const [when, sell, buy] = volumes[0] ?? [];
      const pressure = sell === undefined || buy === undefined ? undefined : divideDecimals(buy, sell, SHARE_PLACES);
      if (when !== undefined && pressure !== undefined) {
        out.push(figure('okx', 'taker-buy-sell-ratio', coin, pressure, when));
      }
    }
    return out;
  }
}
