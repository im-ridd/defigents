import { inPerpScope, type MarketScope, type PerpBook, type PerpQuote, type PerpQuoteProvider } from '@defigents/core';
import type { HyperliquidApi } from './api.ts';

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
}
