import type { Clock } from '@defigents/providers';
import {
  CoinBasket,
  newCoinBasket,
  parseCoinBasketConfig,
  type BasketEvent,
  type BasketQuotes,
  type BasketTarget,
  type CoinBasketState,
} from '@defigents/strategies';
import { readBook, readForReview, readQuotes, type BasketSources } from './basket-market.ts';
import type { OpenRow } from './funding-trials.ts';
import { closeLeaving, keepUp, OneByOne, saveStep, stepEach, type TrialSaver } from './held-coins.ts';

/**
 * The simulated baskets of coins (Agents 7, ADR 0048): every hour the funding paid, the prices and the
 * stops; on Mondays the ranking of the coins and the orders that follow it, at the prices of the venue's
 * real books. No account and no key: the money is simulated.
 */

export type OpenCoinBasket = OpenRow<CoinBasketState>;

export interface CoinBasketStore extends TrialSaver {
  openBaskets(): Promise<OpenCoinBasket[]>;
}

export interface CoinBasketDependencies {
  readonly sources: BasketSources;
  readonly store: CoinBasketStore;
  readonly clock: Clock;
}

/** What a review leaves to do: what to trade, and what it had to say when it was not made. */
interface Review {
  readonly made: boolean;
  readonly targets: readonly BasketTarget[];
  readonly events: readonly BasketEvent[];
}
const NO_REVIEW: Review = { made: false, targets: [], events: [] };

export class CoinBasketRunner {
  readonly #deps: CoinBasketDependencies;
  readonly #steps = new OneByOne();

  constructor(deps: CoinBasketDependencies) {
    this.#deps = deps;
  }

  /** Steps every open basket, one run after the other; returns how many were saved. */
  step(): Promise<number> {
    return this.#steps.run(async () =>
      stepEach('coin basket', await this.#deps.store.openBaskets(), (row) => this.#stepOne(row)),
    );
  }

  async #stepOne(row: OpenCoinBasket): Promise<boolean> {
    const { sources, clock } = this.#deps;
    const config = parseCoinBasketConfig(row.config);
    const quotes = await readQuotes(sources);
    const now = clock.now();
    const state = row.state ?? newCoinBasket(config, now);
    const basket = new CoinBasket(state, config);
    const events = await keepUp(basket, sources, quotes, now);
    if (row.stopping) basket.leaveAll();
    const review = row.stopping ? NO_REVIEW : await this.#review(basket, quotes, now);
    events.push(...review.events, ...(await this.#trade(basket, review)));
    return saveStep(this.#deps, row, basket, state, events);
  }

  /** The review of the Monday, when it is due and everything it needs could be read. */
  async #review(basket: CoinBasket, quotes: BasketQuotes, now: number): Promise<Review> {
    const monday = basket.due(now);
    if (monday === undefined) return NO_REVIEW;
    const { sources, clock } = this.#deps;
    const reading = await readForReview(sources, quotes, monday);
    if (!basket.isReady(reading, now)) return { ...NO_REVIEW, events: basket.wait(reading) };
    if (basket.hasTooFew(reading)) return { ...NO_REVIEW, events: [basket.pass(reading)] };
    // Reading all of that takes minutes: the orders are sized on the prices of now.
    const current = await readQuotes(sources);
    basket.follow(current, clock.now());
    return { made: true, targets: basket.review(reading, current, clock.now()), events: [] };
  }

  /** What has to be closed first, then the rest: the money of the one pays for the other. */
  async #trade(basket: CoinBasket, { made, targets }: Review): Promise<BasketEvent[]> {
    const { sources, clock } = this.#deps;
    const events = await closeLeaving(basket, sources);
    for (const target of targets) {
      events.push(...basket.trade(target, await readBook(sources, target.coin), clock.now()));
    }
    return made ? [...events, basket.reviewed(events)] : events;
  }
}
