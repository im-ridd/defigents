import { sumDecimals, type MarketMetric, type MarketMetricsProvider } from '@defigents/core';
import { systemClock, type Clock, type HttpClient } from '@defigents/providers';
import { z } from 'zod';
import { DecimalNumber, figure, readJson } from './shared.ts';

export const DEFILLAMA_STABLECOIN_CHAINS_URL = 'https://stablecoins.llama.fi/stablecoinchains';
export const DEFILLAMA_STABLECOIN_CHART_URL = 'https://stablecoins.llama.fi/stablecoincharts';
/** The networks holding the most stablecoins. */
const CHAINS = 8;
/** Days kept from each history: a month, for the 30-day change. */
const DAYS = 31;
/** The histories are daily and weigh a few MB: read twice a day at most. */
const EVERY_MS = 12 * 3_600_000;

/** USD value of every peg (dollar, euro, ...), each counted at its own rate. */
const Pegs = z.record(z.string(), DecimalNumber);
const Chains = z.array(z.object({ name: z.string().min(1).max(60), totalCirculatingUSD: Pegs }));
const Chart = z.array(
  z.object({
    date: z.union([z.number().int(), z.string().regex(/^\d+$/).transform(Number)]),
    totalCirculatingUSD: Pegs,
  }),
);

export interface DefiLlamaStablecoinChainsOptions {
  readonly http: HttpClient;
  readonly clock?: Clock | undefined;
}

/**
 * Stablecoins in circulation on the networks holding the most (SM-2h), from DefiLlama: where the
 * dry powder sits and where it is moving, the last month of each, daily. Subject: the network's
 * name (`Ethereum`, `Tron`). Read at most twice a day; in between it gives nothing.
 */
export class DefiLlamaStablecoinChains implements MarketMetricsProvider {
  readonly id = 'defillama-stablecoin-chains';
  readonly #http: HttpClient;
  readonly #clock: Clock;
  #readAt: number | undefined;

  constructor(options: DefiLlamaStablecoinChainsOptions) {
    this.#http = options.http;
    this.#clock = options.clock ?? systemClock;
  }

  async metrics(): Promise<readonly MarketMetric[]> {
    const now = this.#clock.now();
    if (this.#readAt !== undefined && now - this.#readAt < EVERY_MS) return [];
    const chains = await readJson(this.#http, DEFILLAMA_STABLECOIN_CHAINS_URL, Chains, 'stablecoin chains');
    const total = (pegs: Readonly<Record<string, string>>): number =>
      Object.values(pegs).reduce((sum, v) => sum + Number(v), 0);
    const largest = chains
      .toSorted((a, b) => total(b.totalCirculatingUSD) - total(a.totalCirculatingUSD))
      .slice(0, CHAINS);
    const out: MarketMetric[] = [];
    for (const { name } of largest) {
      const url = `${DEFILLAMA_STABLECOIN_CHART_URL}/${encodeURIComponent(name)}`;
      const days = await readJson(this.#http, url, Chart, `stablecoin chart of ${name}`);
      for (const day of days.slice(-DAYS)) {
        out.push(
          figure(
            'defillama',
            'stablecoin-supply',
            name,
            sumDecimals(Object.values(day.totalCirculatingUSD)),
            day.date * 1000,
          ),
        );
      }
    }
    this.#readAt = now;
    return out;
  }
}
