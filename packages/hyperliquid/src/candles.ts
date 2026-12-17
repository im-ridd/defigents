import {
  HYPERLIQUID,
  parseAssetId,
  perpCoin,
  type AssetId,
  type ChainId,
  type MarketCandle,
  type MarketCandleProvider,
  type MarketCandleRequest,
  type VenueCandleRequest,
  type VenueCandles,
  type VenueNetwork,
} from '@defigents/core';
import type { HyperliquidApi } from './api.ts';

/** The venue keeps the last 5000 candles of each interval. */
const MAX_CANDLES = 5000;

export interface HyperliquidCandlesOptions {
  readonly id: string;
  readonly network: VenueNetwork;
  readonly api: HyperliquidApi;
}

/**
 * A perp's candles on Hyperliquid: the chart of the trade ticket (Agents 3-10c) and the history of
 * the strategies (Agents 4-4), with the volume.
 */
export class HyperliquidCandles implements VenueCandles, MarketCandleProvider {
  readonly id: string;
  readonly venue: ChainId = HYPERLIQUID;
  readonly source = 'hyperliquid';
  readonly network: VenueNetwork;
  readonly maxCandles = MAX_CANDLES;
  readonly #api: HyperliquidApi;

  constructor(options: HyperliquidCandlesOptions) {
    this.id = options.id;
    this.network = options.network;
    this.#api = options.api;
  }

  supports(market: AssetId): boolean {
    const parts = parseAssetId(market);
    return parts.chainId === this.venue && parts.assetNamespace === 'perp';
  }

  candles(request: VenueCandleRequest): Promise<readonly MarketCandle[]> {
    return this.marketCandles(request);
  }

  async marketCandles(request: MarketCandleRequest): Promise<readonly MarketCandle[]> {
    if (!this.supports(request.market)) return [];
    const raw = await this.#api.candles(
      perpCoin(request.market),
      request.interval,
      request.from.getTime(),
      request.to.getTime(),
    );
    return raw
      .map((c) => ({ start: new Date(c.t), open: c.o, high: c.h, low: c.l, close: c.c, volume: c.v }))
      .sort((a, b) => a.start.getTime() - b.start.getTime());
  }
}
