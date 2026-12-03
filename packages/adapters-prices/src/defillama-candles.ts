import {
  decimalFromNumber,
  type AssetId,
  type Candle,
  type CandleInterval,
  type CandleProvider,
  type CandleRequest,
  type ChartAsset,
} from '@defigents/core';
import { ProviderError, type HttpClient } from '@defigents/providers';
import { z } from 'zod';
import { DEFILLAMA_BASE_URL, llamaKey } from './defillama.ts';

/** Tokens per request at most: the chart endpoint takes several keys at once. */
const KEYS_PER_REQUEST = 10;
/** DefiLlama's own limit of points per request, all tokens together (it answers 400 above). */
const MAX_POINTS = 500;
const MIN_CONFIDENCE = 0.5;
const PERIOD_SECONDS: Readonly<Record<CandleInterval, number>> = { '1h': 3600, '1d': 86_400 };

const ChartSchema = z.object({ coins: z.record(z.string(), z.unknown()) });
const ChartCoinSchema = z.object({
  confidence: z.number().nullish(),
  prices: z.array(z.object({ timestamp: z.number().int(), price: z.number().nonnegative() })),
});

export interface DefiLlamaCandlesOptions {
  readonly http: HttpClient;
}

function chunk<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/** A point of the feed as a candle of its interval: one price, so open, high, low and close agree. */
function toCandles(prices: readonly { timestamp: number; price: number }[], period: number): Candle[] {
  const byStart = new Map<number, Candle>();
  for (const { timestamp, price } of prices) {
    // Points come a few seconds around each interval's start.
    const start = Math.round(timestamp / period) * period;
    const usd = decimalFromNumber(price);
    byStart.set(start, { start: new Date(start * 1000), open: usd, high: usd, low: usd, close: usd });
  }
  return [...byStart.values()];
}

/**
 * Prices of DefiLlama's chart (free, no key, ADR 0021) as candles, for every token it knows: up to
 * ten tokens per request, at most 500 points per request in all. Wide chart candles take their high and low from these
 * points, so a day's candle built from hourly points still shows how far the price moved.
 */
export class DefiLlamaCandles implements CandleProvider {
  readonly id = 'defillama-candles';
  readonly maxCandles = MAX_POINTS;
  readonly #options: DefiLlamaCandlesOptions;

  constructor(options: DefiLlamaCandlesOptions) {
    this.#options = options;
  }

  supports(asset: ChartAsset): boolean {
    return llamaKey(asset.asset) !== undefined;
  }

  async getCandles(request: CandleRequest): Promise<ReadonlyMap<AssetId, readonly Candle[]>> {
    const keyed = request.assets.flatMap((a) => {
      const key = llamaKey(a.asset);
      return key === undefined ? [] : [{ asset: a.asset, key }];
    });
    const out = new Map<AssetId, readonly Candle[]>();
    // Every token of a request counts against the same 500 points: long reads go one token at a time.
    const span = Math.max(1, Math.min(request.count, MAX_POINTS));
    const perRequest = Math.max(1, Math.min(KEYS_PER_REQUEST, Math.floor(MAX_POINTS / span)));
    for (const group of chunk(keyed, perRequest)) {
      const coins = await this.#read(
        group.map((g) => g.key),
        request,
      );
      for (const { asset, key } of group) {
        const candles = coins.get(key.toLowerCase());
        if (candles && candles.length > 0) out.set(asset, candles);
      }
    }
    return out;
  }

  async #read(keys: readonly string[], request: CandleRequest): Promise<Map<string, Candle[]>> {
    const { http } = this.#options;
    const period = PERIOD_SECONDS[request.interval];
    // Aligned on the interval, so the points land on the intervals' starts.
    const start = Math.floor(request.from.getTime() / 1000 / period) * period;
    const span = Math.max(1, Math.min(request.count, MAX_POINTS));
    const url = `${DEFILLAMA_BASE_URL}/chart/${keys.join(',')}?start=${String(start)}&span=${String(span)}&period=${request.interval}`;
    const parsed = ChartSchema.safeParse(await http.json({ url }));
    if (!parsed.success) throw new ProviderError(http.service, 'invalid-response', 'invalid chart');
    const out = new Map<string, Candle[]>();
    for (const [key, raw] of Object.entries(parsed.data.coins)) {
      const coin = ChartCoinSchema.safeParse(raw).data;
      // A price DefiLlama itself doubts is left to the next source.
      if (coin === undefined || (coin.confidence ?? 1) < MIN_CONFIDENCE) continue;
      out.set(key.toLowerCase(), toCandles(coin.prices, period));
    }
    return out;
  }
}
