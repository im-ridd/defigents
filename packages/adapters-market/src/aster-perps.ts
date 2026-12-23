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
import { ASTER_API_URL, ASTER_DEFAULT_HOURS } from './aster.ts';
import { DecimalText, MINUTE_MS, perHour, readJson, rowsOf, tapeOf } from './shared.ts';

const BOOK_LEVELS = 100;

const List = z.array(z.unknown());
const Premium = z.object({ symbol: z.string(), markPrice: DecimalText, lastFundingRate: DecimalText });
const Interval = z.object({ symbol: z.string(), fundingIntervalHours: z.number().int().positive() });
const Ticker = z.object({ symbol: z.string(), quoteVolume: DecimalText });
/** The markets and whether they trade: `SETTLING` and the like stay in the other lists. */
const Exchange = z.object({ symbols: z.array(z.unknown()) });
const Listed = z.object({ symbol: z.string(), status: z.string() });
const Level = z.tuple([DecimalText, DecimalText]).transform(([price, size]) => ({ price, size }));
const Book = z.object({ bids: z.array(Level), asks: z.array(Level) });
/** Start, open, high, low, close, volume, and what is not read. */
const Candle = z
  .tuple([z.number().int(), DecimalText, DecimalText, DecimalText, DecimalText, DecimalText], z.unknown())
  .transform(([start, , high, low, close, volume]) => ({ start, high, low, close, volume }));
const USDT_PERP = /^([A-Z0-9]+)USDT$/;

/** Aster's perpetuals (ADR 0045), a DEX with Binance's API: public prices and books. */
export class AsterPerps implements PerpQuoteProvider {
  readonly id = 'aster-perps';
  readonly venue = 'aster';
  readonly #http: HttpClient;

  constructor(options: { readonly http: HttpClient }) {
    this.#http = options.http;
  }

  async quotes(scope?: MarketScope): Promise<readonly PerpQuote[]> {
    const exchange = await readJson(this.#http, `${ASTER_API_URL}/exchangeInfo`, Exchange, 'exchange info');
    const listed = rowsOf(exchange.symbols, Listed, this.#http.service, 'exchange info');
    const trading = new Set(listed.filter((s) => s.status === 'TRADING').map((s) => s.symbol));
    const premiums = await this.#rows('premiumIndex', Premium);
    const hours = new Map((await this.#rows('fundingInfo', Interval)).map((i) => [i.symbol, i.fundingIntervalHours]));
    const volumes = new Map((await this.#rows('ticker/24hr', Ticker)).map((t) => [t.symbol, t.quoteVolume]));
    return premiums.flatMap((p) => {
      const coin = USDT_PERP.exec(p.symbol)?.[1];
      const volume24h = volumes.get(p.symbol);
      const funding = perHour(p.lastFundingRate, hours.get(p.symbol) ?? ASTER_DEFAULT_HOURS);
      if (coin === undefined || volume24h === undefined || funding === undefined) return [];
      if (!trading.has(p.symbol) || !inPerpScope(coin, scope)) return [];
      return [{ venue: this.venue, coin, mark: p.markPrice, funding, volume24h }];
    });
  }

  book(coin: string): Promise<PerpBook> {
    const url = `${ASTER_API_URL}/depth?symbol=${encodeURIComponent(coin)}USDT&limit=${String(BOOK_LEVELS)}`;
    return readJson(this.#http, url, Book, 'order book');
  }

  async tape(coin: string, from: number, minutes: number): Promise<PerpTape> {
    const span = `startTime=${String(from)}&endTime=${String(from + minutes * MINUTE_MS)}&limit=${String(minutes)}`;
    const url = `${ASTER_API_URL}/klines?symbol=${encodeURIComponent(coin)}USDT&interval=1m&${span}`;
    return tapeOf(await readJson(this.#http, url, z.array(Candle), 'candles'), from, minutes);
  }

  async #rows<T>(path: string, schema: z.ZodType<T>): Promise<T[]> {
    return rowsOf(await readJson(this.#http, `${ASTER_API_URL}/${path}`, List, path), schema, this.#http.service, path);
  }
}
