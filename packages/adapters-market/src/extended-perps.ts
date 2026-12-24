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
import { DecimalText, readJson, rowsOf, tapeOfTrades } from './shared.ts';

export const EXTENDED_API_URL = 'https://api.starknet.extended.exchange/api/v1';

const List = z.object({ status: z.literal('OK'), data: z.array(z.unknown()) });
const Market = z.object({
  name: z.string(),
  type: z.literal('PERPETUAL'),
  /** A delisted market stays in the list with its last price and a normal funding rate. */
  status: z.string(),
  /** A market without a book of its own: its prices are only indicative and post-only orders do not exist. */
  isRfq: z.boolean(),
  marketStats: z.object({ markPrice: DecimalText, fundingRate: DecimalText, dailyVolume: DecimalText }),
});
const Level = z.object({ price: DecimalText, qty: DecimalText }).transform((l) => ({ price: l.price, size: l.qty }));
const Book = z.object({ status: z.literal('OK'), data: z.object({ bid: z.array(Level), ask: z.array(Level) }) });
const Trade = z.object({ T: z.number().int(), p: DecimalText }).transform(({ T, p }) => ({ at: T, price: p }));
const Trades = z.object({ status: z.literal('OK'), data: z.array(Trade) });
/** The trades it gives, the last ones, whatever is asked. */
const LAST_TRADES = 50;
const USD_PERP = /^([A-Z0-9]+)-USD$/;

/** Extended's perpetuals (ADR 0045): public prices and books, funding paid every hour. */
export class ExtendedPerps implements PerpQuoteProvider {
  readonly id = 'extended-perps';
  readonly venue = 'extended';
  readonly #http: HttpClient;

  constructor(options: { readonly http: HttpClient }) {
    this.#http = options.http;
  }

  async quotes(scope?: MarketScope): Promise<readonly PerpQuote[]> {
    const { data } = await readJson(this.#http, `${EXTENDED_API_URL}/info/markets`, List, 'markets');
    return rowsOf(data, Market, this.#http.service, 'markets').flatMap((m) => {
      const coin = USD_PERP.exec(m.name)?.[1];
      if (coin === undefined || m.status !== 'ACTIVE' || m.isRfq || !inPerpScope(coin, scope)) return [];
      const { markPrice, fundingRate, dailyVolume } = m.marketStats;
      return [{ venue: this.venue, coin, mark: markPrice, funding: fundingRate, volume24h: dailyVolume }];
    });
  }

  async book(coin: string): Promise<PerpBook> {
    const url = `${EXTENDED_API_URL}/info/markets/${encodeURIComponent(coin)}-USD/orderbook`;
    const { data } = await readJson(this.#http, url, Book, 'order book');
    return { bids: data.bid, asks: data.ask };
  }

  /** From the last trades: Extended's own candles move without any. */
  async tape(coin: string, from: number, minutes: number): Promise<PerpTape> {
    const url = `${EXTENDED_API_URL}/info/markets/${encodeURIComponent(coin)}-USD/trades`;
    const { data } = await readJson(this.#http, url, Trades, 'trades');
    return tapeOfTrades(data, LAST_TRADES, from, minutes);
  }
}
