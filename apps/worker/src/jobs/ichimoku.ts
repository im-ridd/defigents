import type { Clock } from '@defigents/providers';
import {
  ichimokuCandleDays,
  IchimokuTrial,
  newIchimokuTrial,
  parseIchimokuConfig,
  viewCoins,
  type BasketEvent,
  type BasketQuotes,
  type DailyReading,
  type IchimokuState,
} from '@defigents/strategies';
import { isDown, readBook, readDays, readQuotes, type HeldSources } from './basket-market.ts';
import type { OpenRow } from './funding-trials.ts';
import { closeLeaving, keepUp, OneByOne, saveStep, stepEach, type TrialSaver } from './held-coins.ts';

/**
 * The simulated Ichimoku on many coins (Agents 10, ADR 0059): every hour the funding paid, the prices and
 * the safety stops; every night the conditions of the most traded coins and the orders that follow, at the
 * prices of the venue's real books. No account and no key: the money is simulated.
 */

export type OpenIchimokuTrial = OpenRow<IchimokuState>;

export interface IchimokuStore extends TrialSaver {
  openTrials(): Promise<OpenIchimokuTrial[]>;
}

export interface IchimokuDependencies {
  readonly sources: HeldSources;
  readonly store: IchimokuStore;
  readonly clock: Clock;
}

export class IchimokuRunner {
  readonly #deps: IchimokuDependencies;
  readonly #steps = new OneByOne();

  constructor(deps: IchimokuDependencies) {
    this.#deps = deps;
  }

  /** Steps every open trial, one run after the other; returns how many were saved. */
  step(): Promise<number> {
    return this.#steps.run(async () =>
      stepEach('ichimoku trial', await this.#deps.store.openTrials(), (row) => this.#stepOne(row)),
    );
  }

  async #stepOne(row: OpenIchimokuTrial): Promise<boolean> {
    const { sources, clock } = this.#deps;
    const config = parseIchimokuConfig(row.config);
    const quotes = await readQuotes(sources);
    const now = clock.now();
    const state = row.state ?? newIchimokuTrial(config, now);
    const trial = new IchimokuTrial(state, config);
    const events = await keepUp(trial, sources, quotes, now);
    if (row.stopping) trial.leaveAll();
    const day = row.stopping ? undefined : trial.due(now);
    // Without a night to look at there can still be something that a thin book did not let go.
    events.push(...(day === undefined ? await closeLeaving(trial, sources) : await this.#night(trial, day, quotes)));
    return saveStep(this.#deps, row, trial, state, events);
  }

  /** Looks at the coins, closes, then opens: the place and the money of the one are for the other. */
  async #night(trial: IchimokuTrial, day: number, quotes: BasketQuotes): Promise<BasketEvent[]> {
    const { sources, clock } = this.#deps;
    const reading = await this.#read(trial, day, quotes);
    if (!trial.isReady(reading, clock.now())) return [...trial.wait(reading), ...(await closeLeaving(trial, sources))];
    // Reading all of that takes minutes: the orders are sized on the prices of now.
    const current = await readQuotes(sources);
    trial.follow(current, clock.now());
    const events = [...trial.review(reading), ...(await closeLeaving(trial, sources))];
    for (const signal of trial.signals(clock.now())) {
      events.push(trial.open(signal, current, await readBook(sources, signal.coin), clock.now()));
    }
    return [...events, trial.reviewed(events)];
  }

  async #read(trial: IchimokuTrial, day: number, quotes: BasketQuotes): Promise<DailyReading> {
    const held = new Set(trial.account.positions.map((p) => p.coin));
    const { candles, unread } = await readDays(this.#deps.sources, quotes, ichimokuCandleDays(day), held);
    return { day, coins: isDown(unread) ? [] : viewCoins(candles, day, held), unread };
  }
}
