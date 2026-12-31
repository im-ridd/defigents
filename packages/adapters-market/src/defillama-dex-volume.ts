import {
  compareDecimals,
  decimal,
  relativeChange,
  sumDecimals,
  WHOLE_MARKET,
  type DecimalString,
  type MarketMetric,
  type MarketMetricsProvider,
} from '@defigents/core';
import { systemClock, type Clock, type HttpClient } from '@defigents/providers';
import { z } from 'zod';
import { Cadence, DecimalNumber, figure, readJson, rowsOf } from './shared.ts';

export const DEFILLAMA_DEXS_URL =
  'https://api.llama.fi/overview/dexs?excludeTotalDataChart=true&excludeTotalDataChartBreakdown=true';
/** The most used DEXs kept. */
const DEXS = 8;
/** The answer weighs about 3 MB: read four times a day at most. */
const EVERY_MS = 6 * 3_600_000;

const ZERO = decimal('0');
const Usd = DecimalNumber.nullish().transform((usd) => usd ?? ZERO);

const Answer = z.object({ protocols: z.array(z.unknown()) });
/** Only DEXs: the list also has prediction markets, bridges and launchpads. */
const Dex = z.object({
  category: z.literal('Dexs'),
  name: z.string().min(1).max(100),
  /** The versions of one DEX (Uniswap V3, V4) share it. */
  parentProtocol: z.string().nullish(),
  /** With a parent, its name comes first. */
  linkedProtocols: z.array(z.string().min(1).max(100)).nullish(),
  total24h: Usd,
  total7d: Usd,
  total14dto7d: Usd,
});
type Dex = z.infer<typeof Dex>;

interface Volume {
  readonly day: DecimalString;
  /** The last 7 days against the 7 before; null from nothing. */
  readonly change7d: DecimalString | null;
}

function volumeOf(rows: readonly Dex[]): Volume {
  return {
    day: sumDecimals(rows.map((r) => r.total24h)),
    change7d: relativeChange(sumDecimals(rows.map((r) => r.total7d)), sumDecimals(rows.map((r) => r.total14dto7d))),
  };
}

/** The versions of each DEX together, under the DEX's name. */
function byDex(rows: readonly Dex[]): Map<string, Dex[]> {
  const out = new Map<string, Dex[]>();
  for (const row of rows) {
    const name = row.parentProtocol ? (row.linkedProtocols?.[0] ?? row.name) : row.name;
    out.set(name, [...(out.get(name) ?? []), row]);
  }
  return out;
}

export interface DefiLlamaDexVolumeOptions {
  readonly http: HttpClient;
  readonly clock?: Clock | undefined;
}

/**
 * What people trade on DEXs (ADR 0034), from DefiLlama: the last 24 hours in USD and the last week
 * against the one before, for all of them and for the most used (subject: the DEX's name). Read at
 * most four times a day; in between it gives nothing.
 */
export class DefiLlamaDexVolume implements MarketMetricsProvider {
  readonly id = 'defillama-dex-volume';
  readonly #http: HttpClient;
  readonly #clock: Clock;
  readonly #cadence: Cadence;

  constructor(options: DefiLlamaDexVolumeOptions) {
    this.#http = options.http;
    this.#clock = options.clock ?? systemClock;
    this.#cadence = new Cadence(this.#clock, EVERY_MS);
  }

  async metrics(): Promise<readonly MarketMetric[]> {
    return this.#cadence.run(async () => {
      const { protocols } = await readJson(this.#http, DEFILLAMA_DEXS_URL, Answer, 'DEX volumes');
      const rows = rowsOf(protocols, Dex, this.#http.service, 'DEX');
      const largest = [...byDex(rows)]
        .map(([name, versions]) => ({ name, volume: volumeOf(versions) }))
        .toSorted((a, b) => compareDecimals(b.volume.day, a.volume.day))
        .slice(0, DEXS);
      const at = this.#clock.now();
      return [{ name: WHOLE_MARKET, volume: volumeOf(rows) }, ...largest].flatMap(({ name, volume }) => [
        figure('defillama', 'dex-volume-24h', name, volume.day, at),
        ...(volume.change7d === null ? [] : [figure('defillama', 'dex-volume-change-7d', name, volume.change7d, at)]),
      ]);
    });
  }
}
