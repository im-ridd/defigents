import {
  multiplyDecimals,
  roundDecimal,
  scopeNamer,
  type DecimalString,
  type LiquidatedSide,
  type Liquidation,
  type LiquidationListener,
  type LiquidationStream,
} from '@defigents/core';
import { StreamSocket, type HttpClient, type SocketFactory, type StreamSocketOptions } from '@defigents/providers';
import { z } from 'zod';
import { bybitUsdtPerps } from './bybit.ts';
import { okxData } from './okx.ts';
import { DecimalText, EpochMs, rowsOf } from './shared.ts';

/**
 * Liquidations from the venues' public streams (SM-2h, ADR 0035): Binance's of every perpetual,
 * Bybit's of the coins read, OKX's of every swap. Each message becomes liquidations in USD under
 * the Hyperliquid name; what is outside the scope, or malformed, is left out.
 */

export const BINANCE_LIQUIDATIONS_URL = 'wss://fstream.binance.com/market/ws/!forceOrder@arr';
export const BYBIT_PUBLIC_URL = 'wss://stream.bybit.com/v5/public/linear';
export const OKX_PUBLIC_URL = 'wss://ws.okx.com/ws/v5/public';

const USD_PLACES = 2;
const MINUTE_MS = 60_000;
/** Binance may stay quiet for minutes in a calm market: only a long silence means a dead line. */
const BINANCE_IDLE_MS = 15 * MINUTE_MS;
/** Bybit and OKX answer the keep-alive, so a minute without a message is a dead line. */
const KEEP_ALIVE_MS = 20_000;
const ANSWERED_IDLE_MS = MINUTE_MS;
/** Bybit takes the coins to follow in groups of ten. */
const BYBIT_TOPICS_PER_REQUEST = 10;
/** How often the coins followed on Bybit and OKX's contract sizes are read again. */
const REFRESH_MS = 30 * MINUTE_MS;
/** `BTCUSDT`, `1000PEPEUSDC`: the base before its quote. */
const PERP = /^([A-Z0-9]+)USD[TC]$/;

export interface LiquidationStreamOptions {
  /** For the lists the streams need (Bybit's symbols, OKX's contract sizes). */
  readonly http?: HttpClient;
  readonly connect?: SocketFactory;
  readonly onEvent?: StreamSocketOptions['onEvent'];
}

type Namer = (base: string) => string | undefined;

const usdOf = (quantity: DecimalString, price: DecimalString): DecimalString =>
  roundDecimal(multiplyDecimals(quantity, price), USD_PLACES);

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

function liquidation(
  venue: string,
  name: Namer,
  base: string | undefined,
  side: LiquidatedSide,
  usd: DecimalString,
  atMs: number,
): Liquidation[] {
  const coin = base === undefined ? undefined : name(base);
  return coin === undefined ? [] : [{ venue, coin, side, usd, atMs }];
}

const BinanceOrder = z.object({
  e: z.literal('forceOrder'),
  o: z.object({ s: z.string(), S: z.enum(['BUY', 'SELL']), ap: DecimalText, z: DecimalText, T: EpochMs }),
});

/** A Binance `forceOrder`: a forced sale closes a long. */
export function binanceLiquidations(text: string, name: Namer): Liquidation[] {
  const parsed = BinanceOrder.safeParse(parseJson(text));
  if (!parsed.success) return [];
  const { s, S, ap, z: filled, T } = parsed.data.o;
  return liquidation('binance', name, PERP.exec(s)?.[1], S === 'SELL' ? 'long' : 'short', usdOf(filled, ap), T);
}

const BybitMessage = z.object({
  topic: z.string().startsWith('allLiquidation.'),
  data: z.array(z.unknown()),
});
const BybitLiquidation = z.object({
  T: EpochMs,
  s: z.string(),
  S: z.enum(['Buy', 'Sell']),
  v: DecimalText,
  p: DecimalText,
});

/** A Bybit `allLiquidation` message: Bybit marks a long closed with `Buy`. */
export function bybitLiquidations(text: string, name: Namer): Liquidation[] {
  const parsed = BybitMessage.safeParse(parseJson(text));
  if (!parsed.success) return [];
  return parsed.data.data.flatMap((row) => {
    const l = BybitLiquidation.safeParse(row);
    if (!l.success) return [];
    const { T, s, S, v, p } = l.data;
    return liquidation('bybit', name, PERP.exec(s)?.[1], S === 'Buy' ? 'long' : 'short', usdOf(v, p), T);
  });
}

/** An OKX swap's contract: how much of the coin (linear) or how many dollars (inverse) one is. */
export interface OkxContract {
  readonly base: string;
  readonly size: DecimalString;
  readonly inverse: boolean;
}

const OkxMessage = z.object({
  arg: z.object({ channel: z.literal('liquidation-orders') }),
  data: z.array(z.object({ instId: z.string(), details: z.array(z.unknown()) })),
});
const OkxDetail = z.object({ side: z.enum(['buy', 'sell']), sz: DecimalText, bkPx: DecimalText, ts: EpochMs });

/** An OKX `liquidation-orders` message: sizes in contracts; a forced sale closes a long. */
export function okxLiquidations(text: string, name: Namer, contracts: ReadonlyMap<string, OkxContract>): Liquidation[] {
  const parsed = OkxMessage.safeParse(parseJson(text));
  if (!parsed.success) return [];
  return parsed.data.data.flatMap((order) => {
    const contract = contracts.get(order.instId);
    if (!contract) return [];
    return order.details.flatMap((row) => {
      const d = OkxDetail.safeParse(row);
      if (!d.success) return [];
      const { side, sz, bkPx, ts } = d.data;
      const amount = multiplyDecimals(sz, contract.size);
      const usd = contract.inverse ? roundDecimal(amount, USD_PLACES) : usdOf(amount, bkPx);
      return liquidation('okx', name, contract.base, side === 'sell' ? 'long' : 'short', usd, ts);
    });
  });
}

const OkxInstrument = z.object({
  instId: z.string(),
  ctType: z.enum(['linear', 'inverse']),
  ctVal: DecimalText,
  ctValCcy: z.string(),
});
/** `BTC-USDT-SWAP`, `BTC-USD-SWAP`: the base. */
const OKX_SWAP = /^([A-Z0-9]+)-(?:USDT|USDC|USD)-SWAP$/;

/** OKX's swaps with their contract size, from its public list. */
export async function okxContracts(http: HttpClient): Promise<Map<string, OkxContract>> {
  const rows = rowsOf(
    await okxData(http, 'public/instruments?instType=SWAP', 'instruments'),
    OkxInstrument,
    http.service,
    'instruments',
  );
  return new Map(
    rows.flatMap((r) => {
      const base = OKX_SWAP.exec(r.instId)?.[1];
      return base === undefined ? [] : [[r.instId, { base, size: r.ctVal, inverse: r.ctType === 'inverse' }] as const];
    }),
  );
}

/** Starts a socket and what refreshes it; the function returned stops both. */
function run(socket: StreamSocket, refresh?: () => void): () => void {
  socket.start();
  const timer = refresh ? setInterval(refresh, REFRESH_MS) : undefined;
  return () => {
    if (timer) clearInterval(timer);
    socket.stop();
  };
}

/** Binance's liquidations of every USDⓈ-M perpetual: at most the last one of each second per coin. */
export class BinanceLiquidations implements LiquidationStream {
  readonly id = 'binance-liquidations';
  readonly #options: LiquidationStreamOptions;

  constructor(options: LiquidationStreamOptions = {}) {
    this.#options = options;
  }

  listen(listener: LiquidationListener): () => void {
    let name = scopeNamer(listener.scope());
    const socket = new StreamSocket({
      service: 'binance-liquidations',
      url: BINANCE_LIQUIDATIONS_URL,
      idleMs: BINANCE_IDLE_MS,
      connect: this.#options.connect,
      onEvent: this.#options.onEvent,
      onOpen: () => {
        name = scopeNamer(listener.scope());
      },
      onMessage: (text) => {
        const batch = binanceLiquidations(text, name);
        if (batch.length > 0) listener.liquidations(batch);
      },
    });
    return run(socket, () => {
      name = scopeNamer(listener.scope());
    });
  }
}

/** Bybit's liquidations of the coins read: one topic per coin, added as the coins change. */
export class BybitLiquidations implements LiquidationStream {
  readonly id = 'bybit-liquidations';
  readonly #options: LiquidationStreamOptions & { readonly http: HttpClient };

  constructor(options: LiquidationStreamOptions & { readonly http: HttpClient }) {
    this.#options = options;
  }

  listen(listener: LiquidationListener): () => void {
    let name = scopeNamer(listener.scope());
    let subscribed = new Set<string>();
    const subscribe = async (send: (text: string) => void): Promise<void> => {
      name = scopeNamer(listener.scope());
      const wanted = (await bybitUsdtPerps(this.#options.http)).filter((symbol) => {
        const base = PERP.exec(symbol)?.[1];
        return base !== undefined && name(base) !== undefined && !subscribed.has(symbol);
      });
      for (let i = 0; i < wanted.length; i += BYBIT_TOPICS_PER_REQUEST) {
        const symbols = wanted.slice(i, i + BYBIT_TOPICS_PER_REQUEST);
        send(JSON.stringify({ op: 'subscribe', args: symbols.map((s) => `allLiquidation.${s}`) }));
        for (const symbol of symbols) subscribed.add(symbol);
      }
    };
    const socket = new StreamSocket({
      service: 'bybit-liquidations',
      url: BYBIT_PUBLIC_URL,
      idleMs: ANSWERED_IDLE_MS,
      heartbeat: { text: JSON.stringify({ op: 'ping' }), everyMs: KEEP_ALIVE_MS },
      connect: this.#options.connect,
      onEvent: this.#options.onEvent,
      onOpen: (send) => {
        subscribed = new Set();
        return subscribe(send);
      },
      onMessage: (text) => {
        const batch = bybitLiquidations(text, name);
        if (batch.length > 0) listener.liquidations(batch);
      },
    });
    return run(socket, () => {
      subscribe((text) => socket.send(text)).catch((error: unknown) => {
        this.#options.onEvent?.('error', { service: 'bybit-liquidations', error: String(error) });
      });
    });
  }
}

/** OKX's liquidations of every swap, one channel; sizes in contracts, read from its list of swaps. */
export class OkxLiquidations implements LiquidationStream {
  readonly id = 'okx-liquidations';
  readonly #options: LiquidationStreamOptions & { readonly http: HttpClient };

  constructor(options: LiquidationStreamOptions & { readonly http: HttpClient }) {
    this.#options = options;
  }

  listen(listener: LiquidationListener): () => void {
    let name = scopeNamer(listener.scope());
    let contracts = new Map<string, OkxContract>();
    const refresh = async (): Promise<void> => {
      name = scopeNamer(listener.scope());
      contracts = await okxContracts(this.#options.http);
    };
    const socket = new StreamSocket({
      service: 'okx-liquidations',
      url: OKX_PUBLIC_URL,
      idleMs: ANSWERED_IDLE_MS,
      heartbeat: { text: 'ping', everyMs: KEEP_ALIVE_MS },
      connect: this.#options.connect,
      onEvent: this.#options.onEvent,
      onOpen: async (send) => {
        if (contracts.size === 0) await refresh();
        send(JSON.stringify({ op: 'subscribe', args: [{ channel: 'liquidation-orders', instType: 'SWAP' }] }));
      },
      onMessage: (text) => {
        const batch = okxLiquidations(text, name, contracts);
        if (batch.length > 0) listener.liquidations(batch);
      },
    });
    return run(socket, () => {
      refresh().catch((error: unknown) => {
        this.#options.onEvent?.('error', { service: 'okx-liquidations', error: String(error) });
      });
    });
  }
}
