import {
  inPerpScope,
  type MarketScope,
  type PerpBook,
  type PerpQuote,
  type PerpQuoteProvider,
  type PerpTape,
} from '@defigents/core';
import { ProviderError, type HttpClient } from '@defigents/providers';
import { z } from 'zod';
import { LIGHTER_FUNDING_URL, LIGHTER_RATE_HOURS, LighterRates } from './lighter.ts';
import { DecimalNumber, DecimalText, MINUTE_MS, perHour, readJson, rowsOf, tapeOf } from './shared.ts';

export const LIGHTER_API_URL = 'https://mainnet.zklighter.elliot.ai/api/v1';
const BOOK_ORDERS = 100;

const Details = z.object({ order_book_details: z.array(z.unknown()) });
const Market = z.object({
  symbol: z.string(),
  market_id: z.number().int().nonnegative(),
  market_type: z.literal('perp'),
  status: z.string(),
  is_frozen: z.boolean(),
  mark_price: DecimalText,
  daily_quote_token_volume: DecimalNumber,
});
const Order = z
  .object({ price: DecimalText, remaining_base_amount: DecimalText })
  .transform((o) => ({ price: o.price, size: o.remaining_base_amount }));
const Book = z.object({ bids: z.array(Order), asks: z.array(Order) });

const Candle = z
  .object({ t: z.number().int(), l: DecimalNumber, h: DecimalNumber, c: DecimalNumber, v: DecimalNumber })
  .transform((k) => ({ start: k.t, low: k.l, high: k.h, close: k.c, volume: k.v }));
const Candles = z.object({ c: z.array(Candle) });

/** Lighter's perpetuals (ADR 0045), a DEX: public prices and books, funding paid every hour. */
export class LighterPerps implements PerpQuoteProvider {
  readonly id = 'lighter-perps';
  readonly venue = 'lighter';
  readonly #http: HttpClient;
  /** Lighter names its markets by number: read with the quotes, or on their own when asked first. */
  #markets = new Map<string, number>();

  constructor(options: { readonly http: HttpClient }) {
    this.#http = options.http;
  }

  async quotes(scope?: MarketScope): Promise<readonly PerpQuote[]> {
    const markets = await this.#open();
    const rates = await this.#rates();
    return markets.flatMap((m) => {
      const funding = rates.get(m.symbol);
      if (funding === undefined || !inPerpScope(m.symbol, scope)) return [];
      return [
        { venue: this.venue, coin: m.symbol, mark: m.mark_price, funding, volume24h: m.daily_quote_token_volume },
      ];
    });
  }

  /** The markets open for trading, their numbers kept. */
  async #open(): Promise<z.infer<typeof Market>[]> {
    const what = 'markets';
    const details = await readJson(this.#http, `${LIGHTER_API_URL}/orderBookDetails`, Details, what);
    const markets = rowsOf(details.order_book_details, Market, this.#http.service, what).filter(
      (m) => m.status === 'active' && !m.is_frozen,
    );
    this.#markets = new Map(markets.map((m) => [m.symbol, m.market_id]));
    return markets;
  }

  async #numberOf(coin: string): Promise<string> {
    if (this.#markets.size === 0) await this.#open();
    const id = this.#markets.get(coin);
    if (id === undefined) throw new ProviderError(this.#http.service, 'rejected', `no market for ${coin}`);
    return String(id);
  }

  async #rates(): Promise<Map<string, PerpQuote['funding']>> {
    const rows = await readJson(this.#http, LIGHTER_FUNDING_URL, LighterRates.answer, 'funding rates');
    const rates = rowsOf(rows.funding_rates, LighterRates.row, this.#http.service, 'funding rates');
    return new Map(
      rates.flatMap((r) => {
        const hourly = r.exchange === this.venue ? perHour(r.rate, LIGHTER_RATE_HOURS) : undefined;
        return hourly === undefined ? [] : [[r.symbol, hourly] as const];
      }),
    );
  }

  async book(coin: string): Promise<PerpBook> {
    const id = await this.#numberOf(coin);
    const url = `${LIGHTER_API_URL}/orderBookOrders?market_id=${id}&limit=${String(BOOK_ORDERS)}`;
    return readJson(this.#http, url, Book, 'order book');
  }

  async tape(coin: string, from: number, minutes: number): Promise<PerpTape> {
    const id = await this.#numberOf(coin);
    const span = `start_timestamp=${String(from)}&end_timestamp=${String(from + minutes * MINUTE_MS)}`;
    const url = `${LIGHTER_API_URL}/candles?market_id=${id}&resolution=1m&${span}&count_back=${String(minutes)}`;
    return tapeOf((await readJson(this.#http, url, Candles, 'candles')).c, from, minutes);
  }
}
