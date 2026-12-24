import type { FundingTrialStep } from '@defigents/db';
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
import { errorText, log } from '../log.ts';
import { readBook, readForReview, readHeld, readQuotes, type BasketSources } from './basket-market.ts';
import type { OpenRow } from './funding-trials.ts';

/**
 * The simulated baskets of coins (Agents 7, ADR 0048): every hour the funding paid, the prices and the
 * stops; on Mondays the ranking of the coins and the orders that follow it, at the prices of the venue's
 * real books. No account and no key: the money is simulated.
 */

export type OpenCoinBasket = OpenRow<CoinBasketState>;

export interface CoinBasketStore {
  openBaskets(): Promise<OpenCoinBasket[]>;
  /** False when the basket ended meanwhile. */
  save(id: string, step: FundingTrialStep): Promise<boolean>;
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
  #running: Promise<unknown> = Promise.resolve();

  constructor(deps: CoinBasketDependencies) {
    this.#deps = deps;
  }

  /** Steps every open basket, one run after the other; returns how many were saved. */
  step(): Promise<number> {
    const run = this.#running.then(() => this.#stepAll());
    this.#running = run.catch(() => undefined);
    return run;
  }

  /** Each one on its own: one failing leaves the others, the job still fails at the end. */
  async #stepAll(): Promise<number> {
    const failures: unknown[] = [];
    let saved = 0;
    for (const row of await this.#deps.store.openBaskets()) {
      try {
        saved += (await this.#stepOne(row)) ? 1 : 0;
      } catch (error) {
        failures.push(error);
        log.warn('coin basket failed', { id: row.id, error: errorText(error) });
      }
    }
    if (failures.length > 0) throw failures[0];
    return saved;
  }

  async #stepOne({ id, config: chosen, state: saved, stopping }: OpenCoinBasket): Promise<boolean> {
    const { sources, store, clock } = this.#deps;
    const config = parseCoinBasketConfig(chosen);
    const quotes = await readQuotes(sources);
    const now = clock.now();
    const state = saved ?? newCoinBasket(config, now);
    const basket = new CoinBasket(state, config);
    basket.follow(quotes, now);
    const held = await readHeld(sources, basket.account.positions, state.fundedHour, now);
    basket.payFunding(held.rate, quotes, now);
    const events = basket.stopOut(held.tapes, now);
    if (stopping) basket.leaveAll();
    const review = stopping ? NO_REVIEW : await this.#review(basket, quotes, now);
    events.push(...review.events, ...(await this.#trade(basket, review)));
    const stopped = stopping && basket.account.positions.length === 0;
    if (stopped) events.push(basket.finish());
    basket.measure();
    return store.save(id, { at: new Date(clock.now()), state, equity: basket.account.equity(), stopped, events });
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
    const events: BasketEvent[] = [];
    for (const position of basket.leaving()) {
      events.push(basket.leave(position, await readBook(sources, position.coin)));
    }
    for (const target of targets) {
      events.push(...basket.trade(target, await readBook(sources, target.coin), clock.now()));
    }
    return made ? [...events, basket.reviewed(events)] : events;
  }
}
