import type { Clock } from './clock.ts';

/**
 * Readings kept for a while: answers that cost a call of a small budget and stay good for hours. The
 * worker keeps them on Valkey, so a restart or a deploy does not ask for them again. Values are JSON,
 * and whoever reads one checks its shape: it may have been kept by an older version of the app.
 */
export interface ReadingStore {
  /** The reading kept under `key`; undefined when there is none or its time is over. */
  get(key: string): Promise<unknown>;
  keep(key: string, reading: unknown, forMs: number): Promise<void>;
}

/** Readings in memory, forgotten when the process ends (tests, scripts). */
export class MemoryReadingStore implements ReadingStore {
  readonly #clock: Clock;
  readonly #kept = new Map<string, { readonly json: string; readonly untilMs: number }>();

  constructor(clock: Clock) {
    this.#clock = clock;
  }

  get(key: string): Promise<unknown> {
    const kept = this.#kept.get(key);
    const live = kept !== undefined && kept.untilMs > this.#clock.now();
    return Promise.resolve(live ? JSON.parse(kept.json) : undefined);
  }

  keep(key: string, reading: unknown, forMs: number): Promise<void> {
    this.#kept.set(key, { json: JSON.stringify(reading), untilMs: this.#clock.now() + forMs });
    return Promise.resolve();
  }
}
