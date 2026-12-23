import {
  compareDecimals,
  inPerpScope,
  type DecimalString,
  type MarketScope,
  type PerpBook,
  type PerpMinute,
  type PerpQuote,
  type PerpQuoteProvider,
  type PerpTape,
} from '@defigents/core';
import type { HttpClient } from '@defigents/providers';
import { z } from 'zod';
import { DecimalText, MINUTE_MS, readJson, rowsOf } from './shared.ts';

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
const Trade = z.object({ T: z.number().int(), p: DecimalText });
const Trades = z.object({ status: z.literal('OK'), data: z.array(Trade) });
/** The trades it gives, the last ones, whatever is asked. */
const LAST_TRADES = 50;
const USD_PERP = /^([A-Z0-9]+)-USD$/;

const lower = (a: DecimalString, b: DecimalString): DecimalString => (compareDecimals(a, b) <= 0 ? a : b);
const higher = (a: DecimalString, b: DecimalString): DecimalString => (compareDecimals(a, b) >= 0 ? a : b);

/** Trades from the oldest, minute by minute. */
function minutesOf(trades: readonly z.infer<typeof Trade>[]): PerpMinute[] {
  const minutes = new Map<number, PerpMinute>();
  for (const { T, p } of trades) {
    const start = Math.floor(T / MINUTE_MS) * MINUTE_MS;
    const { low, high } = minutes.get(start) ?? { low: p, high: p };
    minutes.set(start, { start, low: lower(low, p), high: higher(high, p), close: p });
  }
  return [...minutes.values()];
}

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
    const trades = [...data].sort((a, b) => a.T - b.T);
    const oldest = trades[0]?.T ?? from;
    // A full answer may hide older trades of its first minute.
    const since = data.length < LAST_TRADES ? from : (Math.floor(oldest / MINUTE_MS) + 1) * MINUTE_MS;
    const start = Math.max(from, since);
    const kept = minutesOf(trades).filter((m) => m.start >= start && m.start < from + minutes * MINUTE_MS);
    return { from: start, minutes: kept };
  }
}
