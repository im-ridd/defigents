import type { Clock } from './clock.ts';

/**
 * Spreads calls to one provider over time: at most one call every `minIntervalMs`.
 * Bursts are what triggered Alchemy's throughput warnings in the spikes, so calls queue instead.
 * In-process only: one worker process talks to providers (ADR 0008).
 */
export class IntervalRateLimiter {
  readonly #clock: Clock;
  readonly #minIntervalMs: number;
  #nextSlot = 0;

  constructor(clock: Clock, minIntervalMs: number) {
    this.#clock = clock;
    this.#minIntervalMs = Math.max(0, minIntervalMs);
  }

  async acquire(): Promise<void> {
    const now = this.#clock.now();
    const slot = Math.max(now, this.#nextSlot);
    this.#nextSlot = slot + this.#minIntervalMs;
    if (slot > now) await this.#clock.sleep(slot - now);
  }
}
