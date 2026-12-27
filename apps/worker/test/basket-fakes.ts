import {
  decimal,
  perpCoin,
  type FundingHistoryProvider,
  type FundingHistoryRequest,
  type FundingRate,
  type MarketCandle,
  type MarketCandleProvider,
  type MarketCandleRequest,
  type PerpBook,
  type PerpMinute,
  type PerpQuote,
  type PerpQuoteProvider,
  type PerpTape,
} from '@defigents/core';
import type { FundingTrialStep } from '@defigents/db';
import type { CoinBasketState, IchimokuState } from '@defigents/strategies';
import type { BasketSources } from '../src/jobs/basket-market.ts';
import type { CoinBasketStore, OpenCoinBasket } from '../src/jobs/coin-baskets.ts';
import type { OpenRow } from '../src/jobs/funding-trials.ts';
import type { IchimokuStore, OpenIchimokuTrial } from '../src/jobs/ichimoku.ts';

/** A venue with its history and stores in memory for the steps of the simulated trials with many coins. */

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** What can stop answering; `trades` are the minutes the stops are checked on. */
export type FakeRead = 'quotes' | 'books' | 'trades' | 'candles' | 'paid' | 'signal';

/** Fifteen coins at 100 USDC: on Binance C00 pays the least and C14 the most, on the venue all the same. */
export class FakeCoinMarket {
  coins = Array.from({ length: 15 }, (_, i) => `C${String(i).padStart(2, '0')}`);
  readonly prices = new Map<string, number>();
  /** What a coin closed its days at, by how many days before the last one asked; without it, 100 and 105 by turns. */
  readonly closes = new Map<string, (ago: number) => number>();
  /** USD traded in 24 hours, ten million without it. */
  readonly volumes = new Map<string, string>();
  /** What each coin traded at lately, when it matters. */
  readonly trades = new Map<string, readonly PerpMinute[]>();
  /** The rate of every hour on the venue, and the one its quotes tell for the hour going on. */
  paidRate = '0';
  quotedRate = '0';
  /** The last hour Binance has published. */
  published = Number.POSITIVE_INFINITY;
  readonly down = new Set<FakeRead>();
  /** The coins whose books, candles or fundings alone cannot be read. */
  readonly unreadable = new Set<string>();
  /** Every read, as `what coin`. */
  readonly reads: string[] = [];

  /** How many times something was read. */
  count(what: FakeRead): number {
    return this.reads.filter((r) => r.startsWith(what)).length;
  }

  async #read(what: FakeRead, coin = ''): Promise<void> {
    await Promise.resolve();
    this.reads.push(`${what} ${coin}`.trim());
    if (this.down.has(what) || this.unreadable.has(coin)) throw new Error(`no ${what}`);
  }

  #price(coin: string): string {
    return String(this.prices.get(coin) ?? 100);
  }

  readonly #perps: PerpQuoteProvider = {
    id: 'hyperliquid',
    venue: 'hyperliquid',
    quotes: async (): Promise<PerpQuote[]> => {
      await this.#read('quotes');
      return this.coins.map((coin) => ({
        venue: 'hyperliquid',
        coin,
        mark: decimal(this.#price(coin)),
        funding: decimal(this.quotedRate),
        volume24h: decimal(this.volumes.get(coin) ?? '10000000'),
      }));
    },
    book: async (coin): Promise<PerpBook> => {
      await this.#read('books', coin);
      const level = { price: decimal(this.#price(coin)), size: decimal('1000') };
      return { bids: [level], asks: [level] };
    },
    tape: async (coin, from): Promise<PerpTape> => {
      await this.#read('trades', coin);
      return { from, minutes: (this.trades.get(coin) ?? []).filter((m) => m.start >= from) };
    },
  };

  /** A hundred days at 100 and 105 USDC by turns, ten million USD each. */
  readonly #candles: MarketCandleProvider = {
    id: 'hyperliquid-history',
    source: 'hyperliquid',
    maxCandles: 5000,
    supports: () => true,
    marketCandles: async ({ market, from, to }: MarketCandleRequest): Promise<MarketCandle[]> => {
      await this.#read('candles', perpCoin(market));
      const days = Math.round((to.getTime() - from.getTime()) / DAY) + 1;
      return Array.from({ length: days }, (_, i) => {
        const start = new Date(from.getTime() + i * DAY);
        const closeOf = this.closes.get(perpCoin(market));
        const byTurns = (start.getTime() / DAY) % 2 === 0 ? 100 : 105;
        const price = decimal(String(closeOf?.(days - 1 - i) ?? byTurns));
        return { start, open: price, high: price, low: price, close: price, volume: decimal('100000') };
      });
    },
  };

  #fundings(id: 'paid' | 'signal', rateOf: (coin: string) => string, last: () => number): FundingHistoryProvider {
    return {
      id,
      venue: id === 'paid' ? 'hyperliquid' : 'binance',
      maxHours: 500,
      supports: () => true,
      fundingHistory: async ({ market, from, to }: FundingHistoryRequest): Promise<FundingRate[]> => {
        const coin = perpCoin(market);
        await this.#read(id, coin);
        const rates: FundingRate[] = [];
        for (let at = from.getTime(); at <= Math.min(to.getTime(), last()); at += HOUR) {
          rates.push({ at: new Date(at), rate: decimal(rateOf(coin)) });
        }
        return rates;
      },
    };
  }

  sources(): BasketSources {
    return {
      perps: this.#perps,
      candles: this.#candles,
      paid: this.#fundings(
        'paid',
        () => this.paidRate,
        () => Number.POSITIVE_INFINITY,
      ),
      signal: this.#fundings(
        'signal',
        (coin) => (Number(coin.slice(1)) / 1e6).toFixed(6),
        () => this.published,
      ),
    };
  }
}

class MemoryTrialStore<State> {
  readonly rows = new Map<string, OpenRow<State>>();
  readonly steps: (FundingTrialStep & { readonly id: string })[] = [];
  readonly #config: unknown;

  constructor(config: unknown) {
    this.#config = config;
  }

  add(id: string, config: unknown = this.#config): void {
    this.rows.set(id, { id, config, stopping: false, state: null });
  }

  stop(id: string): void {
    const row = this.rows.get(id);
    if (row) this.rows.set(id, { ...row, stopping: true });
  }

  /** The kinds of the events of the last step. */
  kinds(): string[] {
    return (this.steps.at(-1)?.events ?? []).map((e) => e.kind);
  }

  stateOf(id: string): State {
    const state = this.rows.get(id)?.state;
    if (!state) throw new Error(`${id} has no state`);
    return state;
  }

  /** As the database does: what comes back is a copy, so a step that fails changes nothing. */
  protected open(): Promise<OpenRow<State>[]> {
    return Promise.resolve(structuredClone([...this.rows.values()]));
  }

  save(id: string, step: FundingTrialStep): Promise<boolean> {
    const copy = JSON.parse(JSON.stringify(step)) as FundingTrialStep;
    const row = this.rows.get(id);
    if (row === undefined) return Promise.resolve(false);
    if (step.stopped) this.rows.delete(id);
    else this.rows.set(id, { ...row, state: copy.state as State });
    this.steps.push({ ...copy, at: step.at, id });
    return Promise.resolve(true);
  }
}

export class MemoryBasketStore extends MemoryTrialStore<CoinBasketState> implements CoinBasketStore {
  constructor() {
    super({ kind: 'coin-basket', capital: '1000' });
  }

  openBaskets(): Promise<OpenCoinBasket[]> {
    return this.open();
  }
}

export class MemoryIchimokuStore extends MemoryTrialStore<IchimokuState> implements IchimokuStore {
  constructor() {
    super({ kind: 'ichimoku', capital: '1000' });
  }

  openTrials(): Promise<OpenIchimokuTrial[]> {
    return this.open();
  }
}
