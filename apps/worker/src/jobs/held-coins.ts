import type { FundingTrialStep } from '@defigents/db';
import type { Clock } from '@defigents/providers';
import type { BasketEvent, BasketQuotes, HeldCoins } from '@defigents/strategies';
import { errorText, log } from '../log.ts';
import { readBook, readHeld, type HeldSources } from './basket-market.ts';
import type { OpenRow } from './funding-trials.ts';

/**
 * What the simulated trials that hold many coins do alike, whatever chose the coins (ADR 0048, 0059): one
 * step after the other, each trial on its own; the prices, the funding and the stops; the end.
 */

export interface TrialSaver {
  /** False when the trial ended meanwhile. */
  save(id: string, step: FundingTrialStep): Promise<boolean>;
}

/** Runs the steps asked one after the other, never two at once. */
export class OneByOne {
  #running: Promise<unknown> = Promise.resolve();

  run<T>(step: () => Promise<T>): Promise<T> {
    const run = this.#running.then(step);
    this.#running = run.catch(() => undefined);
    return run;
  }
}

/** Each one on its own: one failing leaves the others, the job still fails at the end. Returns how many were saved. */
export async function stepEach<Row extends OpenRow<unknown>>(
  what: string,
  rows: readonly Row[],
  stepOne: (row: Row) => Promise<boolean>,
): Promise<number> {
  const failures: unknown[] = [];
  let saved = 0;
  for (const row of rows) {
    try {
      saved += (await stepOne(row)) ? 1 : 0;
    } catch (error) {
      failures.push(error);
      log.warn(`${what} failed`, { id: row.id, error: errorText(error) });
    }
  }
  if (failures.length > 0) throw failures[0];
  return saved;
}

/** The hours since the last step: the prices, the funding paid, and what reached its stop. */
export async function keepUp(
  held: HeldCoins,
  sources: HeldSources,
  quotes: BasketQuotes,
  now: number,
): Promise<BasketEvent[]> {
  held.follow(quotes, now);
  const { tapes, rate } = await readHeld(sources, held.account.positions, held.fundedHour, now);
  held.payFunding(rate, quotes, now);
  return held.stopOut(tapes, now);
}

/** Closes in their books the positions marked to leave. */
export async function closeLeaving(held: HeldCoins, sources: HeldSources): Promise<BasketEvent[]> {
  const events: BasketEvent[] = [];
  for (const position of held.leaving()) {
    events.push(held.leave(position, await readBook(sources, position.coin)));
  }
  return events;
}

/** Saves the step; a trial that was asked to stop ends with it once nothing is left open. */
export function saveStep(
  { store, clock }: { readonly store: TrialSaver; readonly clock: Clock },
  { id, stopping }: Pick<OpenRow<unknown>, 'id' | 'stopping'>,
  held: HeldCoins,
  state: unknown,
  events: readonly BasketEvent[],
): Promise<boolean> {
  const stopped = stopping && held.account.positions.length === 0;
  const all = stopped ? [...events, held.finish()] : events;
  held.measure();
  const equity = held.account.equity();
  return store.save(id, { at: new Date(clock.now()), state, equity, stopped, events: all });
}
