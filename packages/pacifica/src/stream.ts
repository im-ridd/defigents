import {
  decimal,
  PACIFICA,
  perpAssetId,
  type ChainId,
  type MarketListener,
  type MarketStream,
  type MarketTick,
  type VenueNetwork,
} from '@defigents/core';
import { followPrices, systemClock, type Clock, type SocketFactory } from '@defigents/providers';
import { z } from 'zod';

/**
 * Pacifica's mark prices as they stream (Agents 8-4): one `prices` subscription gives every market
 * about every three seconds. The mark is the price its stops trigger on, unlike a mid.
 */

export const PACIFICA_WS_URLS: Readonly<Record<VenueNetwork, string>> = {
  mainnet: 'wss://ws.pacifica.fi/ws',
  testnet: 'wss://test-ws.pacifica.fi/ws',
};

/** The venue drops a connection silent for a minute, and any after a day. */
const PING_EVERY_MS = 30_000;
const IDLE_MS = 45_000;
const POSITIVE = /^(?=.*[1-9])\d+(?:\.\d+)?$/;

const Prices = z.object({
  channel: z.literal('prices'),
  data: z.array(z.object({ symbol: z.string().min(1), mark: z.string(), timestamp: z.number().int().positive() })),
});

export interface PacificaMarketStreamOptions {
  readonly id: string;
  readonly network: VenueNetwork;
  readonly connect?: SocketFactory | undefined;
  readonly clock?: Clock | undefined;
  readonly onEvent?: ((event: 'open' | 'close' | 'error', details: Record<string, unknown>) => void) | undefined;
}

export class PacificaMarketStream implements MarketStream {
  readonly id: string;
  readonly venue: ChainId = PACIFICA;
  readonly #options: PacificaMarketStreamOptions;
  readonly #clock: Clock;

  constructor(options: PacificaMarketStreamOptions) {
    this.id = options.id;
    this.#options = options;
    this.#clock = options.clock ?? systemClock;
  }

  /** A price is as old as the venue says, and never from the future: a late one must look late. */
  #ticks(message: unknown, wanted: ReadonlySet<string>): MarketTick[] {
    const parsed = Prices.safeParse(message);
    if (!parsed.success) return [];
    const now = this.#clock.now();
    return parsed.data.data.flatMap(({ symbol, mark, timestamp }): MarketTick[] => {
      const market = symbol.includes('-') ? undefined : perpAssetId(PACIFICA, symbol);
      if (market === undefined || !wanted.has(market) || !POSITIVE.test(mark)) return [];
      return [{ market, kind: 'mark', price: decimal(mark), at: new Date(Math.min(now, timestamp)) }];
    });
  }

  listen(listener: MarketListener): () => void {
    const { network, connect, onEvent } = this.#options;
    return followPrices(
      {
        service: this.id,
        url: PACIFICA_WS_URLS[network],
        subscribe: { method: 'subscribe', params: { source: 'prices' } },
        ping: { message: { method: 'ping' }, everyMs: PING_EVERY_MS },
        idleMs: IDLE_MS,
        ticksOf: (message, wanted) => this.#ticks(message, wanted),
        clock: this.#clock,
        connect,
        onEvent,
      },
      listener,
    );
  }
}
