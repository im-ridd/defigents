import { systemClock, type Clock } from './clock.ts';

const WINDOW_MS = 60_000;

/**
 * Sliding one-minute budget of request weight, for services that count the cost of a request and
 * not only how many there are. Every request reserves its weight before it leaves and charges what
 * its answer cost more, so a burst of heavy requests slows the next ones down instead of tripping
 * the limit. In-process: services that share an address split the limit between them.
 */
export class WeightBudget {
  readonly #clock: Clock;
  readonly #perMinute: number;
  readonly #spent: { at: number; weight: number }[] = [];

  constructor(perMinute: number, clock: Clock = systemClock) {
    this.#clock = clock;
    this.#perMinute = perMinute;
  }

  #used(now: number): number {
    while (this.#spent.length > 0 && now - (this.#spent[0]?.at ?? now) >= WINDOW_MS) this.#spent.shift();
    return this.#spent.reduce((sum, s) => sum + s.weight, 0);
  }

  /** Waits until `weight` fits in the last minute's budget, then takes it. */
  async reserve(weight: number): Promise<void> {
    const wanted = Math.min(weight, this.#perMinute);
    for (;;) {
      const now = this.#clock.now();
      if (this.#used(now) + wanted <= this.#perMinute) {
        this.#spent.push({ at: now, weight: wanted });
        return;
      }
      const oldest = this.#spent[0]?.at ?? now;
      await this.#clock.sleep(Math.max(1, oldest + WINDOW_MS - now));
    }
  }

  /** Records weight already spent (the extra of a large answer). */
  charge(weight: number): void {
    if (weight > 0) this.#spent.push({ at: this.#clock.now(), weight });
  }

  /** Weight spent in the last minute (admin page). */
  usedInLastMinute(): number {
    return this.#used(this.#clock.now());
  }
}
