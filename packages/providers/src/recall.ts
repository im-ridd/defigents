import type { Clock } from './clock.ts';

/**
 * Keys remembered until a moment: answers not worth asking again for a while (a token a provider
 * does not know, a price read a moment ago). The worker keeps them on Valkey, so a restart or a
 * deploy does not spend a small monthly budget all over again.
 */
export interface RecallStore {
  /** The keys among `keys` still remembered. */
  held(keys: readonly string[]): Promise<Set<string>>;
  /** Remembers `key` until `untilMs`. */
  hold(key: string, untilMs: number): Promise<void>;
}

/** In-memory recall: forgotten when the process ends (tests, scripts). */
export class MemoryRecallStore implements RecallStore {
  readonly #clock: Clock;
  readonly #until = new Map<string, number>();

  constructor(clock: Clock) {
    this.#clock = clock;
  }

  held(keys: readonly string[]): Promise<Set<string>> {
    const now = this.#clock.now();
    return Promise.resolve(new Set(keys.filter((key) => (this.#until.get(key) ?? 0) > now)));
  }

  hold(key: string, untilMs: number): Promise<void> {
    this.#until.set(key, untilMs);
    return Promise.resolve();
  }
}
