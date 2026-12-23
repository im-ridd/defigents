import type { MarketMetric, MarketMetricsProvider, MarketScope, PerpQuoteProvider } from '@defigents/core';
import { systemClock, type Clock } from '@defigents/providers';
import { figure } from './shared.ts';

/** The hourly `funding` series of a venue (ADR 0034) from its public quotes. */
export class PerpFunding implements MarketMetricsProvider {
  readonly id: string;
  readonly #quotes: PerpQuoteProvider;
  readonly #clock: Clock;

  constructor(quotes: PerpQuoteProvider, clock: Clock = systemClock) {
    this.id = `${quotes.venue}-funding`;
    this.#quotes = quotes;
    this.#clock = clock;
  }

  async metrics(scope?: MarketScope): Promise<readonly MarketMetric[]> {
    const quotes = await this.#quotes.quotes(scope);
    const at = this.#clock.now();
    return quotes.map((q) => figure(q.venue, 'funding', q.coin, q.funding, at));
  }
}
