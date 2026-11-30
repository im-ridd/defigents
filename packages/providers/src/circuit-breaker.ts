import type { Clock } from './clock.ts';
import { ProviderError } from './errors.ts';

export interface BreakerPolicy {
  /** Consecutive failures that open the circuit. */
  readonly failureThreshold: number;
  /** How long the provider is left alone before one trial call. */
  readonly cooldownMs: number;
}

export type BreakerState = 'closed' | 'open' | 'half-open';

/**
 * Stops calling a provider that keeps failing, so the router moves straight to the next one.
 * After the cooldown a single trial call decides: success closes the circuit, failure reopens it.
 */
export class CircuitBreaker {
  readonly #provider: string;
  readonly #clock: Clock;
  readonly #policy: BreakerPolicy;
  #failures = 0;
  #openedAt: number | undefined;
  #trialInFlight = false;

  constructor(provider: string, clock: Clock, policy: BreakerPolicy) {
    this.#provider = provider;
    this.#clock = clock;
    this.#policy = policy;
  }

  state(): BreakerState {
    if (this.#openedAt === undefined) return 'closed';
    return this.#clock.now() - this.#openedAt >= this.#policy.cooldownMs ? 'half-open' : 'open';
  }

  /** Throws `circuit-open` unless a call may proceed now. */
  ensureCallable(): void {
    const state = this.state();
    if (state === 'closed') return;
    if (state === 'half-open' && !this.#trialInFlight) {
      this.#trialInFlight = true;
      return;
    }
    const retryAfterMs =
      this.#openedAt === undefined ? undefined : this.#openedAt + this.#policy.cooldownMs - this.#clock.now();
    throw new ProviderError(this.#provider, 'circuit-open', 'fornitore in pausa dopo errori ripetuti', {
      retryAfterMs: Math.max(0, retryAfterMs ?? 0),
    });
  }

  recordSuccess(): void {
    this.#failures = 0;
    this.#openedAt = undefined;
    this.#trialInFlight = false;
  }

  recordFailure(): void {
    this.#failures += 1;
    if (this.#trialInFlight || this.#failures >= this.#policy.failureThreshold) {
      this.#openedAt = this.#clock.now();
    }
    this.#trialInFlight = false;
  }

  /** A call that ended without saying anything about health (e.g. a rejected request). */
  recordNeutral(): void {
    this.#trialInFlight = false;
  }
}
