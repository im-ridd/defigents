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

/** Hyperliquid's perpetuals for a position held across venues (ADR 0045): public prices and books. */
export class HyperliquidPerps implements PerpQuoteProvider {
  readonly id = 'hyperliquid-perps';
  readonly venue = 'hyperliquid';
  readonly #api: HyperliquidApi;

  constructor(options: { readonly api: HyperliquidApi }) {
    this.#api = options.api;
  }

  async quotes(scope?: MarketScope): Promise<readonly PerpQuote[]> {
    const markets = await this.#api.marketContexts();
    return markets
      .filter(({ coin }) => inPerpScope(coin, scope))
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
