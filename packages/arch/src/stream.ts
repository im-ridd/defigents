import { ARCH, type ChainId, type MarketListener, type MarketStream, type MarketTick } from '@defigents/core';
import { followPrices, systemClock, type Clock, type SocketFactory } from '@defigents/providers';
import { z } from 'zod';
import { marketOf, type MarketBook } from './markets.ts';
import { ARCH_WS_URL } from './network.ts';
import { coinPrice, whole } from './units.ts';

/** Arch's mark prices as they stream (ADR 0060): one subscription gives every market, by its number. */

export const SUBSCRIBE = { subscribe: 'prices' } as const;
/** Some price comes several times a second; the connection lives on the exchange's own pings. */
const IDLE_MS = 45_000;

const Prices = z.object({
  type: z.literal('prices'),
  markets: z.array(
    z.object({
      market: z.number().int().nonnegative(),
      lots_per_unit: whole,
      mark_price: whole.nullable(),
      mark_at_ms: z.number().int().nonnegative().nullable(),
    }),
  ),
});
type Price = z.infer<typeof Prices>['markets'][number];

export interface ArchMarketStreamOptions {
  readonly id: string;
  /** The markets as last read (`ArchMarkets.known`): the stream does not name them. */
  readonly markets: () => MarketBook;
  readonly connect?: SocketFactory | undefined;
  readonly clock?: Clock | undefined;
  readonly onEvent?: ((event: 'open' | 'close' | 'error', details: Record<string, unknown>) => void) | undefined;
}

export class ArchMarketStream implements MarketStream {
  readonly id: string;
  readonly venue: ChainId = ARCH;
  readonly #options: ArchMarketStreamOptions;
  readonly #clock: Clock;

  constructor(options: ArchMarketStreamOptions) {
    this.id = options.id;
    this.#options = options;
    this.#clock = options.clock ?? systemClock;
  }

  /** A price is as old as Arch says, and never from the future: a late one must look late. */
  #ticks(message: unknown, wanted: ReadonlySet<string>): MarketTick[] {
    const parsed = Prices.safeParse(message);
    if (!parsed.success) return [];
    const now = this.#clock.now();
    const book = this.#options.markets();
    return parsed.data.markets.flatMap((p: Price): MarketTick[] => {
      const known = book.get(p.market);
      if (known === undefined || p.mark_price === null || p.mark_at_ms === null || p.mark_price <= 0n) return [];
      const market = marketOf(known.symbol);
      if (!wanted.has(market)) return [];
      const price = coinPrice(p.mark_price, p.lots_per_unit);
      return [{ market, kind: 'mark', price, at: new Date(Math.min(now, p.mark_at_ms)) }];
    });
  }

  listen(listener: MarketListener): () => void {
    const { connect, onEvent } = this.#options;
    return followPrices(
      {
        service: this.id,
        url: ARCH_WS_URL,
        subscribe: SUBSCRIBE,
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
