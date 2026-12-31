import { WHOLE_MARKET, type MarketMetric, type MarketMetricsProvider } from '@defigents/core';
import { systemClock, type Clock, type HttpClient } from '@defigents/providers';
import { z } from 'zod';
import { Cadence, DecimalNumber, figure, readJson } from './shared.ts';

export const DEFILLAMA_CHAINS_URL = 'https://api.llama.fi/v2/chains';
export const DEFILLAMA_TVL_URL = 'https://api.llama.fi/v2/historicalChainTvl';
/** The networks holding the most. */
const CHAINS = 8;
/** Days kept from each history: a month, for the 30-day change. */
const DAYS = 31;
/** Each network's history is a call of its own: read twice a day at most. */
const EVERY_MS = 12 * 3_600_000;

const Chart = z.array(z.object({ date: z.number().int().positive(), tvl: DecimalNumber }));
const Chains = z.array(z.object({ name: z.string().min(1).max(60), tvl: z.number() }));

/** The last month of a daily history. */
async function monthOf(http: HttpClient, url: string, subject: string): Promise<MarketMetric[]> {
  const days = await readJson(http, url, Chart, `value in DeFi of ${subject}`);
  return days.slice(-DAYS).map((day) => figure('defillama', 'tvl', subject, day.tvl, day.date * 1000));
}

export interface DefiLlamaTvlOptions {
  readonly http: HttpClient;
}

/**
 * Money deposited in DeFi on every network (ADR 0034), from DefiLlama, in USD, daily, the last month
 * of it; today's figure moves during the day.
 */
export class DefiLlamaTvl implements MarketMetricsProvider {
  readonly id = 'defillama-tvl';
  readonly #http: HttpClient;

  constructor(options: DefiLlamaTvlOptions) {
    this.#http = options.http;
  }

  metrics(): Promise<readonly MarketMetric[]> {
    return monthOf(this.#http, DEFILLAMA_TVL_URL, WHOLE_MARKET);
  }
}

export interface DefiLlamaTvlChainsOptions extends DefiLlamaTvlOptions {
  readonly clock?: Clock | undefined;
}

/**
 * The same on the networks holding the most. Subject: the network's name (`Ethereum`, `Base`).
 * Read at most twice a day; in between it gives nothing.
 */
export class DefiLlamaTvlChains implements MarketMetricsProvider {
  readonly id = 'defillama-tvl-chains';
  readonly #http: HttpClient;
  readonly #cadence: Cadence;

  constructor(options: DefiLlamaTvlChainsOptions) {
    this.#http = options.http;
    this.#cadence = new Cadence(options.clock ?? systemClock, EVERY_MS);
  }

  async metrics(): Promise<readonly MarketMetric[]> {
    return this.#cadence.run(async () => {
      const chains = await readJson(this.#http, DEFILLAMA_CHAINS_URL, Chains, 'networks');
      const out: MarketMetric[] = [];
      for (const { name } of chains.toSorted((a, b) => b.tvl - a.tvl).slice(0, CHAINS)) {
        out.push(...(await monthOf(this.#http, `${DEFILLAMA_TVL_URL}/${encodeURIComponent(name)}`, name)));
      }
      return out;
    });
  }
}
