import { addDecimals, decimal, type MarketMetric, type MarketMetricsProvider } from '@defigents/core';
import { systemClock, type Clock, type HttpClient } from '@defigents/providers';
import { z } from 'zod';
import { Cadence, DecimalNumber, figure, readJson, rowsOf } from './shared.ts';

export const DEFILLAMA_HACK_LIST_URL = 'https://api.llama.fi/hacks';
const DAY_MS = 86_400_000;
/** Two months: the last 30 days and the 30 before, with a day to spare. */
const KEPT_MS = 61 * DAY_MS;
/** The whole list since 2011 weighs about 1 MB: read four times a day at most. */
const EVERY_MS = 6 * 3_600_000;

const ZERO = decimal('0');
const Hack = z.object({
  date: z.number().int().positive(),
  name: z.string().trim().min(1).max(120),
  /** USD; missing while nobody knows. */
  amount: z.number().nonnegative().pipe(DecimalNumber).nullish(),
});

export interface DefiLlamaHacksOptions {
  readonly http: HttpClient;
  readonly clock?: Clock | undefined;
}

/**
 * Crypto stolen in hacks (ADR 0034), from DefiLlama: one figure per hack of the last two months, at
 * its day, in USD (zero when the amount is not known). Subject: who was hit. Every reading writes
 * them all again, so the ones written before the last reading are gone from the list or were moved.
 */
export class DefiLlamaHacks implements MarketMetricsProvider {
  readonly id = 'defillama-hacks';
  readonly #http: HttpClient;
  readonly #clock: Clock;
  readonly #cadence: Cadence;

  constructor(options: DefiLlamaHacksOptions) {
    this.#http = options.http;
    this.#clock = options.clock ?? systemClock;
    this.#cadence = new Cadence(this.#clock, EVERY_MS);
  }

  async metrics(): Promise<readonly MarketMetric[]> {
    return this.#cadence.run(async () => {
      const list = await readJson(this.#http, DEFILLAMA_HACK_LIST_URL, z.array(z.unknown()), 'hacks');
      const now = this.#clock.now();
      const out = new Map<string, MarketMetric>();
      for (const { date, name, amount } of rowsOf(list, Hack, this.#http.service, 'hack')) {
        const at = date * 1000;
        if (at > now || at < now - KEPT_MS) continue;
        // Hit twice in a day: one figure, added up.
        const key = `${String(at)}|${name}`;
        const lost = addDecimals(out.get(key)?.value ?? ZERO, amount ?? ZERO);
        out.set(key, figure('defillama', 'hack-loss', name, lost, at));
      }
      return [...out.values()];
    });
  }
}
