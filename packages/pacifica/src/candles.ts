import {
  PACIFICA,
  parseAssetId,
  perpCoin,
  type Candle,
  type ChainId,
  type VenueCandleRequest,
  type VenueCandles,
  type VenueNetwork,
} from '@defigents/core';
import type { PacificaApi } from './api.ts';

/** The venue refuses a longer request, whatever the width. */
const MAX_CANDLES = 4000;

export interface PacificaCandlesOptions {
  readonly id: string;
  /** The same as the API's. */
  readonly network: VenueNetwork;
  readonly api: PacificaApi;
}

/** A perp's candles on Pacifica, from its trades: the chart of the trade ticket (Agents 8-4). */
export class PacificaCandles implements VenueCandles {
  readonly id: string;
  readonly venue: ChainId = PACIFICA;
  readonly network: VenueNetwork;
  readonly maxCandles = MAX_CANDLES;
  readonly #api: PacificaApi;

  constructor(options: PacificaCandlesOptions) {
    this.id = options.id;
    this.network = options.network;
    this.#api = options.api;
  }

  async candles({ market, interval, from, to }: VenueCandleRequest): Promise<readonly Candle[]> {
    const parts = parseAssetId(market);
    if (parts.chainId !== this.venue || parts.assetNamespace !== 'perp') return [];
    const raw = await this.#api.candles(perpCoin(market), interval, from.getTime(), to.getTime());
    return raw
      .map((c) => ({ start: new Date(c.t), open: c.o, high: c.h, low: c.l, close: c.c }))
      .sort((a, b) => a.start.getTime() - b.start.getTime());
  }
}
