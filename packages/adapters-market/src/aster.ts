import { scopeNamer, type MarketMetric, type MarketMetricsProvider, type MarketScope } from '@defigents/core';
import type { HttpClient } from '@defigents/providers';
import { z } from 'zod';
import { DecimalText, EpochMs, figure, perHour, readJson, rowsOf } from './shared.ts';

export const ASTER_API_URL = 'https://fapi.asterdex.com/fapi/v1';
/** The usual interval; the contracts paid more often are listed in `fundingInfo`. */
export const ASTER_DEFAULT_HOURS = 8;

const List = z.array(z.unknown());
const Premium = z.object({ symbol: z.string(), lastFundingRate: DecimalText, time: EpochMs });
const Interval = z.object({ symbol: z.string(), fundingIntervalHours: z.number().int().positive() });
const USDT_PERP = /^([A-Z0-9]+)USDT$/;

export interface AsterOptions {
  readonly http: HttpClient;
}

/** Aster's perpetuals (SM-2h), a DEX with Binance's API: funding per hour, two public calls. */
export class AsterFunding implements MarketMetricsProvider {
  readonly id = 'aster-funding';
  readonly #http: HttpClient;

  constructor(options: AsterOptions) {
    this.#http = options.http;
  }

  async metrics(scope?: MarketScope): Promise<readonly MarketMetric[]> {
    const name = scopeNamer(scope);
    const read = async <T>(path: string, schema: z.ZodType<T>): Promise<T[]> =>
      rowsOf(await readJson(this.#http, `${ASTER_API_URL}/${path}`, List, path), schema, this.#http.service, path);
    const premiums = await read('premiumIndex', Premium);
    const intervals = new Map((await read('fundingInfo', Interval)).map((i) => [i.symbol, i.fundingIntervalHours]));
    return premiums.flatMap((p) => {
      const base = USDT_PERP.exec(p.symbol)?.[1];
      const coin = base === undefined ? undefined : name(base);
      const hourly = perHour(p.lastFundingRate, intervals.get(p.symbol) ?? ASTER_DEFAULT_HOURS);
      return coin === undefined || hourly === undefined ? [] : [figure('aster', 'funding', coin, hourly, p.time)];
    });
  }
}
