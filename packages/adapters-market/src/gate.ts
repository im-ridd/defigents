import {
  decimalFromNumber,
  multiplyDecimals,
  scopeNamer,
  type MarketMetric,
  type MarketMetricsProvider,
  type MarketScope,
} from '@defigents/core';
import { systemClock, type Clock, type HttpClient } from '@defigents/providers';
import { z } from 'zod';
import { DecimalText, figure, perHour, readJson, rowsOf } from './shared.ts';

export const GATE_CONTRACTS_URL = 'https://api.gateio.ws/api/v4/futures/usdt/contracts';
const HOUR_S = 3600;

const Contracts = z.array(z.unknown());
const Contract = z.object({
  name: z.string(),
  funding_rate: DecimalText,
  /** Seconds between two fundings. */
  funding_interval: z.number().int().positive(),
  mark_price: DecimalText,
  /** Contracts held, each `quanto_multiplier` coins. */
  position_size: z.number().int().nonnegative(),
  quanto_multiplier: DecimalText,
  in_delisting: z.boolean().optional(),
});
const USDT_PERP = /^([A-Z0-9]+)_USDT$/;

export interface GateOptions {
  readonly http: HttpClient;
  readonly clock?: Clock | undefined;
}

/**
 * Gate's USDT perpetuals (SM-2h), public data without a key, in one call (about 1.3 MB): funding
 * per hour from each contract's interval, and open interest in USD (contracts held, times the coins
 * in a contract, times the mark price).
 */
export class GateMarket implements MarketMetricsProvider {
  readonly id = 'gate-market';
  readonly #http: HttpClient;
  readonly #clock: Clock;

  constructor(options: GateOptions) {
    this.#http = options.http;
    this.#clock = options.clock ?? systemClock;
  }

  async metrics(scope?: MarketScope): Promise<readonly MarketMetric[]> {
    const name = scopeNamer(scope);
    const contracts = rowsOf(
      await readJson(this.#http, GATE_CONTRACTS_URL, Contracts, 'contracts'),
      Contract,
      this.#http.service,
      'contracts',
    );
    const at = this.#clock.now();
    return contracts.flatMap((c) => {
      const base = USDT_PERP.exec(c.name)?.[1];
      const coin = base === undefined || c.in_delisting === true ? undefined : name(base);
      if (coin === undefined) return [];
      const hourly = perHour(c.funding_rate, c.funding_interval / HOUR_S);
      const coins = multiplyDecimals(decimalFromNumber(c.position_size), c.quanto_multiplier);
      return [
        ...(hourly === undefined ? [] : [figure('gate', 'funding', coin, hourly, at)]),
        figure('gate', 'open-interest', coin, multiplyDecimals(coins, c.mark_price), at),
      ];
    });
  }
}
