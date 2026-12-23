import {
  inPerpScope,
  type MarketScope,
  type PerpBook,
  type PerpQuote,
  type PerpQuoteProvider,
  type PerpTape,
} from '@defigents/core';
import type { HttpClient } from '@defigents/providers';
import { z } from 'zod';
import { DecimalText, MINUTE_MS, readJson, rowsOf, tapeOf } from './shared.ts';

export const PACIFICA_API_URL = 'https://api.pacifica.fi/api/v1';

const List = z.object({ success: z.literal(true), data: z.array(z.unknown()) });
/** `next_funding` is the rate of the hour going on, `funding` the one already paid. */
const Market = z.object({ symbol: z.string(), next_funding: DecimalText, mark: DecimalText, volume_24h: DecimalText });
const Level = z.object({ p: DecimalText, a: DecimalText }).transform((l) => ({ price: l.p, size: l.a }));
const Book = z.object({ success: z.literal(true), data: z.object({ l: z.tuple([z.array(Level), z.array(Level)]) }) });

const Candle = z
  .object({ t: z.number().int(), l: DecimalText, h: DecimalText, c: DecimalText, v: DecimalText })
  .transform((k) => ({ start: k.t, low: k.l, high: k.h, close: k.c, volume: k.v }));
const Candles = z.object({ success: z.literal(true), data: z.array(Candle) });

/** Pacifica's perpetuals (ADR 0045), a DEX on Solana: public prices and books, funding paid every hour. */
export class PacificaPerps implements PerpQuoteProvider {
  readonly id = 'pacifica-perps';
  readonly venue = 'pacifica';
  readonly #http: HttpClient;

  constructor(options: { readonly http: HttpClient }) {
    this.#http = options.http;
  }

  async quotes(scope?: MarketScope): Promise<readonly PerpQuote[]> {
    const { data } = await readJson(this.#http, `${PACIFICA_API_URL}/info/prices`, List, 'prices');
    return rowsOf(data, Market, this.#http.service, 'prices')
      .filter((m) => inPerpScope(m.symbol, scope))
      .map((m) => ({
        venue: this.venue,
        coin: m.symbol,
        mark: m.mark,
        funding: m.next_funding,
        volume24h: m.volume_24h,
      }));
  }

  async book(coin: string): Promise<PerpBook> {
    const url = `${PACIFICA_API_URL}/book?symbol=${encodeURIComponent(coin)}`;
    const { data } = await readJson(this.#http, url, Book, 'order book');
    const [bids, asks] = data.l;
    return { bids, asks };
  }

  async tape(coin: string, from: number, minutes: number): Promise<PerpTape> {
    const span = `start_time=${String(from)}&end_time=${String(from + minutes * MINUTE_MS)}`;
    const url = `${PACIFICA_API_URL}/kline?symbol=${encodeURIComponent(coin)}&interval=1m&${span}`;
    return tapeOf((await readJson(this.#http, url, Candles, 'candles')).data, from, minutes);
  }
}
