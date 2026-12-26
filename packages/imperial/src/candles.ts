import {
  IMPERIAL,
  parseAssetId,
  perpAssetId,
  perpCoin,
  type Candle,
  type ChainId,
  type VenueCandleRequest,
  type VenueCandles,
  type VenueNetwork,
} from '@defigents/core';

/**
 * Imperial gives no candles: the chart of a coin is the one of the same coin on the exchange given,
 * the largest, whose prices the others follow closely (ADR 0057). Only drawn, never traded on.
 */
export class ImperialCandles implements VenueCandles {
  readonly id: string;
  readonly venue: ChainId = IMPERIAL;
  readonly network: VenueNetwork = 'mainnet';
  readonly maxCandles: number;
  readonly #source: VenueCandles;

  constructor(options: { readonly id: string; readonly source: VenueCandles }) {
    this.id = options.id;
    this.#source = options.source;
    this.maxCandles = options.source.maxCandles;
  }

  async candles(request: VenueCandleRequest): Promise<readonly Candle[]> {
    const { chainId, assetNamespace } = parseAssetId(request.market);
    if (chainId !== this.venue || assetNamespace !== 'perp') return [];
    return this.#source.candles({ ...request, market: perpAssetId(this.#source.venue, perpCoin(request.market)) });
  }
}
