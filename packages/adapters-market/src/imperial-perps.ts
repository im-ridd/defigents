import {
  decimal,
  inPerpScope,
  multiplyDecimals,
  type MarketScope,
  type PerpBook,
  type PerpQuote,
  type PerpQuoteProvider,
  type PerpTape,
} from '@defigents/core';
import { ProviderError, type HttpClient } from '@defigents/providers';
import { z } from 'zod';
import { DecimalNumber, MINUTE_MS, readJson, rowsOf } from './shared.ts';

export const IMPERIAL_API_URL = 'https://api.imperial.trade/api/v1';
/** Prices a side; the most it gives is 200. */
const DEPTH = 100;
const PERCENT = decimal('0.01');
const ZERO = decimal('0');

/**
 * An open market. Imperial has a funding rate of its own only while somebody holds a position there, and follows
 * the market behind it (within 0.3% a year on 2026-12-25): without the first, the second is what it would pay.
 */
const Market = z.object({
  symbol: z.string(),
  /** Only to close positions. */
  reduceOnly: z.literal(false),
  markPrice: DecimalNumber,
  /** Percent an hour, positive when longs pay shorts: its own rate, and the one it follows. */
  imperialFundingRate1hPct: DecimalNumber.nullable(),
  fundingRate1hPct: DecimalNumber.nullable(),
  /** USD traded in a day where Imperial takes its prices from; null when it is not known. */
  dailyQuoteTokenVolume: DecimalNumber.nullable(),
});

const Level = z.object({ price: DecimalNumber, size: DecimalNumber });
const Book = z.object({
  bids: z.array(Level),
  asks: z.array(Level),
  /** False when live prices stopped coming: the book is an old one. */
  venueReachable: z.boolean(),
  halt: z.object({ halted: z.boolean() }).nullish(),
});

/**
 * Imperial's perpetuals (ADR 0047), on Solana: it fills every order at the best prices of Lighter's and
 * Hyperliquid's order books together, so its book is theirs and the volume quoted is that of the market
 * behind it, not its own. Public prices, funding paid as time goes by.
 */
export class ImperialPerps implements PerpQuoteProvider {
  readonly id = 'imperial-perps';
  readonly venue = 'imperial';
  readonly #http: HttpClient;

  constructor(options: { readonly http: HttpClient }) {
    this.#http = options.http;
  }

  async quotes(scope?: MarketScope): Promise<readonly PerpQuote[]> {
    const what = 'markets';
    const rows = await readJson(this.#http, `${IMPERIAL_API_URL}/armada/markets`, z.array(z.unknown()), what);
    return rowsOf(rows, Market, this.#http.service, what).flatMap((market) => {
      const hourly = market.imperialFundingRate1hPct ?? market.fundingRate1hPct;
      if (hourly === null || !inPerpScope(market.symbol, scope)) return [];
      return [
        {
          venue: this.venue,
          coin: market.symbol,
          mark: market.markPrice,
          funding: multiplyDecimals(hourly, PERCENT),
          volume24h: market.dailyQuoteTokenVolume ?? ZERO,
        },
      ];
    });
  }

  async book(coin: string): Promise<PerpBook> {
    const query = new URLSearchParams({ asset: coin, depth: String(DEPTH) });
    const url = `${IMPERIAL_API_URL}/armada/orderbook?${query.toString()}`;
    const { bids, asks, venueReachable, halt } = await readJson(this.#http, url, Book, 'order book');
    if (!venueReachable || halt?.halted === true) {
      throw new ProviderError(this.#http.service, 'rejected', `${coin} does not trade now`);
    }
    return { bids, asks };
  }

  /** Imperial does not publish its trades: none is known up to the end of the minutes asked for. */
  tape(_coin: string, from: number, minutes: number): Promise<PerpTape> {
    return Promise.resolve({ from: from + minutes * MINUTE_MS, minutes: [] });
  }
}
