import type { PerpQuoteProvider } from '@defigents/core';
import type { Clock } from '@defigents/providers';
import {
  LIMIT_RULES,
  postPair,
  settlePair,
  tapeStart,
  type FundingPair,
  type LimitOutcome,
  type PostedPair,
} from '@defigents/strategies';
import { errorText, log } from '../log.ts';
import type { FundingTrialStore } from './funding-trials.ts';

/**
 * Limit orders simulated on the pairs of the funding bots (Agents 5-2, ADR 0045): each run posts a few
 * pairs at the best prices of their real books and, at the next one, reads from the venues' trades
 * which orders would have filled. It changes nothing in the trials: it measures.
 */

const MINUTE = 60_000;
/** Pairs posted at each run: four calls each, on venues that count them. */
const PAIRS_A_RUN = 6;
/** Past this the trades are not looked for any more. */
const GIVE_UP_MS = 2 * 3_600_000;

export interface WaitingProbe {
  readonly id: string;
  readonly posted: PostedPair;
}

export interface LimitProbeStore {
  waiting(): Promise<WaitingProbe[]>;
  post(id: string, posted: PostedPair): Promise<boolean>;
  /** `null`: what became of it cannot be known. */
  settle(id: string, outcome: LimitOutcome | null): Promise<boolean>;
}

export interface LimitProbeDependencies {
  readonly venues: readonly PerpQuoteProvider[];
  readonly trials: Pick<FundingTrialStore, 'open'>;
  readonly store: LimitProbeStore;
  readonly clock: Clock;
  readonly newId: () => string;
}

export class LimitProbeRunner {
  readonly #deps: LimitProbeDependencies;
  /** Where the next run starts among the pairs, so that all of them get their turn. */
  #next = 0;

  constructor(deps: LimitProbeDependencies) {
    this.#deps = deps;
  }

  /** Settles what was posted, then posts again; each pair on its own. Returns the pairs settled and posted. */
  async step(): Promise<number> {
    const { store, clock } = this.#deps;
    const failures: unknown[] = [];
    const attempt = async (pair: FundingPair | PostedPair, run: () => Promise<boolean>): Promise<number> => {
      try {
        return (await run()) ? 1 : 0;
      } catch (error) {
        failures.push(error);
        log.warn('limit probe failed', { coin: pair.coin, error: errorText(error) });
        return 0;
      }
    };
    let done = 0;
    for (const probe of await store.waiting()) {
      const over = tapeStart(probe.posted.postedAt) + LIMIT_RULES.waitMinutes * MINUTE;
      if (clock.now() >= over) done += await attempt(probe.posted, () => this.#settle(probe));
    }
    for (const pair of await this.#pairs()) done += await attempt(pair, () => this.#post(pair));
    if (failures.length > 0) throw failures[0];
    return done;
  }

  async #settle({ id, posted }: WaitingProbe): Promise<boolean> {
    const { store, clock } = this.#deps;
    const { coin, short, long, postedAt } = posted;
    const start = tapeStart(postedAt);
    // The leg left behind is taken some minutes after the last fill that counts.
    const minutes = LIMIT_RULES.waitMinutes + LIMIT_RULES.hedgeMinutes;
    try {
      const [shortTape, longTape] = await Promise.all(
        [short, long].map((leg) => this.#venue(leg.venue).tape(coin, start, minutes)),
      );
      if (shortTape === undefined || longTape === undefined) return false;
      return await store.settle(id, settlePair(posted, { short: shortTape, long: longTape }) ?? null);
    } catch (error) {
      if (clock.now() - postedAt > GIVE_UP_MS) await store.settle(id, null);
      throw error;
    }
  }

  async #post(pair: FundingPair): Promise<boolean> {
    const [short, long] = await Promise.all([
      this.#venue(pair.short).book(pair.coin),
      this.#venue(pair.long).book(pair.coin),
    ]);
    const posted = postPair(pair, { short, long }, this.#deps.clock.now());
    return posted === undefined ? false : this.#deps.store.post(this.#deps.newId(), posted);
  }

  /** The pairs the running trials hold or would open, a few at a time in turn. */
  async #pairs(): Promise<FundingPair[]> {
    const trials = await this.#deps.trials.open();
    const pairs = new Map<string, FundingPair>();
    for (const { state, stopping } of trials) {
      if (state === null || stopping) continue;
      const held = state.book.positions.map((p) => ({ coin: p.coin, short: p.short.venue, long: p.long.venue }));
      for (const { coin, short, long } of [...held, ...state.candidates]) {
        pairs.set(`${coin}/${short}/${long}`, { coin, short, long });
      }
    }
    const all = [...pairs.values()];
    const count = Math.min(PAIRS_A_RUN, all.length);
    const turn = Array.from({ length: count }, (_, i) => all[(this.#next + i) % all.length]);
    this.#next += count;
    return turn.filter((pair) => pair !== undefined);
  }

  #venue(id: string): PerpQuoteProvider {
    const venue = this.#deps.venues.find((v) => v.venue === id);
    if (venue === undefined) throw new Error(`No funding venue ${id}`);
    return venue;
  }
}
