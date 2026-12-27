import type { MarketListener, MarketTick } from '@defigents/core';
import type { Clock } from './clock.ts';
import { StreamSocket, type SocketFactory } from './socket.ts';

/**
 * Following a venue's prices on one subscription (ADR 0042): what every `MarketStream` does with its
 * socket, whatever the venue's messages look like. The markets are asked again on each connection.
 */

export interface PriceStreamOptions {
  /** The stream's name, in the log. */
  readonly service: string;
  readonly url: string;
  /** The message that asks for the prices. */
  readonly subscribe: unknown;
  /** The message that keeps the connection, and how often it is sent; none where the venue's own pings do. */
  readonly ping?: { readonly message: unknown; readonly everyMs: number } | undefined;
  /** No message for this long: the connection is dead and is opened again. */
  readonly idleMs: number;
  /** The prices in a message, of the markets wanted only; none in any other message. */
  readonly ticksOf: (message: unknown, wanted: ReadonlySet<string>) => readonly MarketTick[];
  readonly clock: Clock;
  readonly connect?: SocketFactory | undefined;
  readonly onEvent?: ((event: 'open' | 'close' | 'error', details: Record<string, unknown>) => void) | undefined;
}

function parse(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

/** Starts listening, always connected again by itself; the function returned stops it. */
export function followPrices(options: PriceStreamOptions, listener: MarketListener): () => void {
  let wanted: ReadonlySet<string> = new Set();
  let up = false;
  const { ping } = options;
  const now = (): Date => new Date(options.clock.now());
  const socket = new StreamSocket({
    service: options.service,
    url: options.url,
    connect: options.connect,
    idleMs: options.idleMs,
    ...(ping ? { heartbeat: { text: JSON.stringify(ping.message), everyMs: ping.everyMs } } : {}),
    onOpen: (send) => {
      wanted = new Set(listener.markets());
      send(JSON.stringify(options.subscribe));
      up = true;
      listener.connection('up', now());
    },
    onMessage: (text) => {
      const ticks = options.ticksOf(parse(text), wanted);
      if (ticks.length > 0) listener.ticks(ticks);
    },
    onEvent: (event, details) => {
      options.onEvent?.(event, details);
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
