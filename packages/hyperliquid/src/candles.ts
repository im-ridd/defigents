import {
  HYPERLIQUID,
  parseAssetId,
  perpCoin,
  type Candle,
  type ChainId,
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

/** A perp's candles on Hyperliquid (Agents 3-10c): the chart of the trade ticket. */
export class HyperliquidCandles implements VenueCandles {
  readonly id: string;
  readonly venue: ChainId = HYPERLIQUID;
  readonly network: VenueNetwork;
  readonly maxCandles = MAX_CANDLES;
  readonly #api: HyperliquidApi;

  constructor(options: HyperliquidCandlesOptions) {
    this.id = options.id;
    this.network = options.network;
    this.#api = options.api;
  }

  async candles(request: VenueCandleRequest): Promise<readonly Candle[]> {
    const parts = parseAssetId(request.market);
    if (parts.chainId !== this.venue || parts.assetNamespace !== 'perp') return [];
    const raw = await this.#api.candles(
      perpCoin(request.market),
      request.interval,
      request.from.getTime(),
      request.to.getTime(),
    );
    return raw
      .map((c) => ({ start: new Date(c.t), open: c.o, high: c.h, low: c.l, close: c.c }))
      .sort((a, b) => a.start.getTime() - b.start.getTime());
  }
}
