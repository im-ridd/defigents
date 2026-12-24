import {
  inPerpScope,
  type MarketScope,
  type PerpBook,
  type PerpQuote,
  type PerpQuoteProvider,
  type PerpTape,
} from '@defigents/core';
import type { HyperliquidApi } from './api.ts';

const MINUTE_MS = 60_000;

export interface HyperliquidPerpsOptions {
  readonly api: HyperliquidApi;
  /** Quotes every market, those counted by the thousand (`kPEPE`) too: for who trades on this venue alone. */
  readonly everyMarket?: boolean;
}

/** Hyperliquid's perpetuals for a position held across venues (ADR 0045): public prices and books. */
export class HyperliquidPerps implements PerpQuoteProvider {
  readonly id = 'hyperliquid-perps';
  readonly venue = 'hyperliquid';
  readonly #api: HyperliquidApi;
  readonly #everyMarket: boolean;

  constructor(options: HyperliquidPerpsOptions) {
    this.#api = options.api;
    this.#everyMarket = options.everyMarket ?? false;
  }

  async quotes(scope?: MarketScope): Promise<readonly PerpQuote[]> {
    const markets = await this.#api.marketContexts();
    return markets
      .filter(({ coin }) => (this.#everyMarket && scope === undefined) || inPerpScope(coin, scope))
      .map(({ coin, ctx }) => ({
        venue: this.venue,
        coin,
        mark: ctx.markPx,
        funding: ctx.funding,
        volume24h: ctx.dayNtlVlm,
      }));
  }

  async book(coin: string): Promise<PerpBook> {
    const [bids, asks] = await this.#api.book(coin);
    return { bids, asks };
  }

  async tape(coin: string, from: number, minutes: number): Promise<PerpTape> {
    const end = from + minutes * MINUTE_MS;
    const candles = await this.#api.candles(coin, '1m', from, end);
    const traded = candles.filter((c) => c.t >= from && c.t < end && Number(c.v) > 0);
    return { from, minutes: traded.map((c) => ({ start: c.t, low: c.l, high: c.h, close: c.c })) };
  }
}
