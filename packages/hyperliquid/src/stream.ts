import {
  decimal,
  HYPERLIQUID,
  type ChainId,
  type MarketListener,
  type MarketStream,
  type MarketTick,
} from '@defigents/core';
import { StreamSocket, systemClock, type Clock, type SocketFactory } from '@defigents/providers';
import { z } from 'zod';
import { assetOf, isPerpCoin } from './adapters.ts';
import type { HyperliquidNetwork } from './api.ts';

/**
 * Hyperliquid's mid prices as they stream (ADR 0042, Agents 3-6a): one `allMids` subscription gives
 * every market at each block, so a market goes stale only when the whole stream does. The engine
 * uses them for the price band and the freshness of the data; the truth of orders stays with REST.
 */

export const HYPERLIQUID_WS_URLS: Readonly<Record<HyperliquidNetwork, string>> = {
  mainnet: 'wss://api.hyperliquid.xyz/ws',
  testnet: 'wss://api.hyperliquid-testnet.xyz/ws',
};

/** The venue drops a connection silent for a minute: a ping keeps it, an answer proves it alive. */
const PING_EVERY_MS = 30_000;
const IDLE_MS = 45_000;
const DECIMAL = /^\d+(?:\.\d+)?$/;

const MidsSchema = z.object({
  channel: z.literal('allMids'),
  data: z.object({ mids: z.record(z.string(), z.string()) }),
});

export interface HyperliquidMarketStreamOptions {
  readonly id: string;
  readonly network: HyperliquidNetwork;
  readonly connect?: SocketFactory | undefined;
  readonly clock?: Clock | undefined;
  readonly onEvent?: ((event: 'open' | 'close' | 'error', details: Record<string, unknown>) => void) | undefined;
}

function parse(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

export class HyperliquidMarketStream implements MarketStream {
  readonly id: string;
  readonly venue: ChainId = HYPERLIQUID;
  readonly #options: HyperliquidMarketStreamOptions;
  readonly #clock: Clock;

  constructor(options: HyperliquidMarketStreamOptions) {
    this.id = options.id;
    this.#options = options;
    this.#clock = options.clock ?? systemClock;
  }

  #ticks(text: string, wanted: ReadonlySet<string>): MarketTick[] {
    const parsed = MidsSchema.safeParse(parse(text));
    if (!parsed.success) return [];
    const at = new Date(this.#clock.now());
    return Object.entries(parsed.data.data.mids).flatMap(([coin, price]): MarketTick[] => {
      const market = isPerpCoin(coin) ? assetOf(coin) : undefined;
      if (!market || !wanted.has(market) || !DECIMAL.test(price) || /^0(?:\.0+)?$/.test(price)) return [];
      return [{ market, kind: 'mid', price: decimal(price), at }];
    });
  }

  listen(listener: MarketListener): () => void {
    let wanted: ReadonlySet<string> = new Set();
    let up = false;
    const now = (): Date => new Date(this.#clock.now());
    const socket = new StreamSocket({
      service: this.id,
      url: HYPERLIQUID_WS_URLS[this.#options.network],
      connect: this.#options.connect,
      idleMs: IDLE_MS,
      heartbeat: { text: JSON.stringify({ method: 'ping' }), everyMs: PING_EVERY_MS },
      onOpen: (send) => {
        wanted = new Set(listener.markets());
        send(JSON.stringify({ method: 'subscribe', subscription: { type: 'allMids' } }));
        up = true;
        listener.connection('up', now());
      },
      onMessage: (text) => {
        const ticks = this.#ticks(text, wanted);
        if (ticks.length > 0) listener.ticks(ticks);
      },
      onEvent: (event, details) => {
        this.#options.onEvent?.(event, details);
        if (event === 'close' && up) {
          up = false;
          listener.connection('down', now());
        }
      },
    });
    socket.start();
    return () => {
      up = false;
      socket.stop();
    };
  }
}
