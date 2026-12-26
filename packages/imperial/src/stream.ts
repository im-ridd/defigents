import {
  compareDecimals,
  decimal,
  decimalFromNumber,
  IMPERIAL,
  type ChainId,
  type MarketListener,
  type MarketStream,
  type MarketTick,
} from '@defigents/core';
import { followPrices, systemClock, type Clock, type SocketFactory } from '@defigents/providers';
import { z } from 'zod';
import { marketOf } from './markets.ts';

/** Imperial's mark prices as they stream (ADR 0057): one subscription gives every market. */

export const IMPERIAL_WS_URL = 'wss://api.imperial.trade/ws/market';

export const SUBSCRIBE = { type: 'subscribe_armada_tickers' } as const;
const PING_EVERY_MS = 20_000;
const IDLE_MS = 45_000;
const ZERO = decimal('0');

const Prices = z.object({
  type: z.literal('armada_tickers'),
  tickers: z.array(
    z.object({
      symbol: z.string().min(1),
      mark_price: z.union([z.number(), z.string().regex(/^\d+(?:\.\d+)?$/)]).nullable(),
      observed_at_unix_ms: z.number().int().positive(),
    }),
  ),
});

export interface ImperialMarketStreamOptions {
  readonly id: string;
  readonly connect?: SocketFactory | undefined;
  readonly clock?: Clock | undefined;
  readonly onEvent?: ((event: 'open' | 'close' | 'error', details: Record<string, unknown>) => void) | undefined;
}

export class ImperialMarketStream implements MarketStream {
  readonly id: string;
  readonly venue: ChainId = IMPERIAL;
  readonly #options: ImperialMarketStreamOptions;
  readonly #clock: Clock;

  constructor(options: ImperialMarketStreamOptions) {
    this.id = options.id;
    this.#options = options;
    this.#clock = options.clock ?? systemClock;
  }

  /** A price is as old as Imperial says, and never from the future: a late one must look late. */
  #ticks(message: unknown, wanted: ReadonlySet<string>): MarketTick[] {
    const parsed = Prices.safeParse(message);
    if (!parsed.success) return [];
    const now = this.#clock.now();
    return parsed.data.tickers.flatMap(({ symbol, mark_price: raw, observed_at_unix_ms: seen }): MarketTick[] => {
      const market = marketOf(symbol);
      if (raw === null || !wanted.has(market)) return [];
      const price = typeof raw === 'number' ? decimalFromNumber(raw) : decimal(raw);
      if (compareDecimals(price, ZERO) <= 0) return [];
      return [{ market, kind: 'mark', price, at: new Date(Math.min(now, seen)) }];
    });
  }

  listen(listener: MarketListener): () => void {
    const { connect, onEvent } = this.#options;
    return followPrices(
      {
        service: this.id,
        url: IMPERIAL_WS_URL,
        subscribe: SUBSCRIBE,
        ping: { message: { type: 'ping' }, everyMs: PING_EVERY_MS },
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
