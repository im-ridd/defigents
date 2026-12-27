import {
  ARCH,
  parseAssetId,
  type Candle,
  type ChainId,
  type VenueCandleRequest,
  type VenueCandles,
  type VenueNetwork,
} from '@defigents/core';
import type { ArchExchange } from './exchange.ts';
import { marketOf, type ArchMarkets } from './markets.ts';
import { coinPrice } from './units.ts';

const MAX_CANDLES = 1000;

/** A perp's candles on Arch, from the price its marks follow: the chart of the trade ticket (Agents 9-6b). */
export class ArchCandles implements VenueCandles {
  readonly id: string;
  readonly venue: ChainId = ARCH;
  readonly network: VenueNetwork = 'mainnet';
  readonly maxCandles = MAX_CANDLES;
  readonly #exchange: Pick<ArchExchange, 'candles'>;
  readonly #markets: ArchMarkets;

  constructor(options: {
    readonly id: string;
    readonly exchange: Pick<ArchExchange, 'candles'>;
    readonly markets: ArchMarkets;
  }) {
    this.id = options.id;
    this.#exchange = options.exchange;
    this.#markets = options.markets;
  }

  async candles({ market, interval, from, to }: VenueCandleRequest): Promise<readonly Candle[]> {
    const { chainId, assetNamespace } = parseAssetId(market);
    if (chainId !== this.venue || assetNamespace !== 'perp') return [];
    const listed = [...(await this.#markets.book()).values()].find((m) => marketOf(m.symbol) === market);
    if (listed === undefined) return [];
    const price = (raw: bigint) => coinPrice(raw, listed.lots_per_unit);
    const read = await this.#exchange.candles(listed.market, interval, to.getTime());
    return read
      .filter((c) => c.t >= from.getTime() && c.t < to.getTime())
      .map((c) => ({ start: new Date(c.t), open: price(c.o), high: price(c.h), low: price(c.l), close: price(c.c) }))
      .sort((a, b) => a.start.getTime() - b.start.getTime());
  }
}
