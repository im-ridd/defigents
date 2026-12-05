import { CircuitBreaker, type BreakerPolicy, type BreakerState } from './circuit-breaker.ts';
import { systemClock, type Clock } from './clock.ts';
import { asProviderError, countsAgainstHealth, isRetryable, type ProviderError } from './errors.ts';
import {
  consumeQuota,
  MemoryQuotaStore,
  quotaUsage,
  type QuotaLimits,
  type QuotaStore,
  type QuotaUsage,
} from './quota.ts';
import { IntervalRateLimiter } from './rate-limiter.ts';

/** How one external service (Alchemy, Zerion, DefiLlama...) may be called. */
export interface GatePolicy {
  /** Minimum spacing between two calls. */
  readonly minIntervalMs: number;
  readonly quota?: QuotaLimits | undefined;
  /** Attempts per call, the first included. */
  readonly maxAttempts: number;
  readonly baseDelayMs: number;
  /** Longer waits are not worth it: the router tries the next provider instead. */
  readonly maxDelayMs: number;
  readonly breaker: BreakerPolicy;
}

export const DEFAULT_GATE_POLICY: GatePolicy = {
  minIntervalMs: 200,
  maxAttempts: 3,
  baseDelayMs: 500,
  maxDelayMs: 10_000,
  breaker: { failureThreshold: 5, cooldownMs: 60_000 },
};

/** How a service's calls are going in this process (admin page, ADR 0031). */
export interface GateStatus {
  readonly service: string;
  readonly breaker: BreakerState;
  /** Calls and failed calls since the process started. */
  readonly calls: number;
  readonly failures: number;
  readonly lastFailure: { readonly at: string; readonly kind: string; readonly message: string } | null;
  readonly quota: readonly QuotaUsage[];
}

export interface GateDependencies {
  readonly clock?: Clock | undefined;
  readonly quotaStore?: QuotaStore | undefined;
}

/**
 * Every request to one external service goes through its gate (ADR 0002): circuit breaker,
 * quota, rate limit, then the call, with retries on temporary failures. Gates are shared by all
 * adapters of the same service (e.g. Alchemy Portfolio and Alchemy RPC share one budget).
 */
export class ProviderGate {
  readonly service: string;
  readonly #policy: GatePolicy;
  readonly #clock: Clock;
  readonly #quotaStore: QuotaStore;
  readonly #limiter: IntervalRateLimiter;
  readonly #breaker: CircuitBreaker;

  constructor(service: string, policy: GatePolicy, deps: GateDependencies = {}) {
    this.service = service;
    this.#policy = policy;
    this.#clock = deps.clock ?? systemClock;
    this.#quotaStore = deps.quotaStore ?? new MemoryQuotaStore(this.#clock);
    this.#limiter = new IntervalRateLimiter(this.#clock, policy.minIntervalMs);
    this.#breaker = new CircuitBreaker(service, this.#clock, policy.breaker);
  }

  #calls = 0;
  #failures = 0;
  #lastFailure: GateStatus['lastFailure'] = null;

  breakerState(): BreakerState {
    return this.#breaker.state();
  }

  async status(): Promise<GateStatus> {
    return {
      service: this.service,
      breaker: this.#breaker.state(),
      calls: this.#calls,
      failures: this.#failures,
      lastFailure: this.#lastFailure,
      quota: this.#policy.quota
        ? await quotaUsage(this.service, this.#policy.quota, this.#quotaStore, this.#clock)
        : [],
    };
  }

  async run<T>(call: () => Promise<T>): Promise<T> {
    for (let attempt = 1; ; attempt++) {
      const result = await this.#attempt(call);
      if (result.ok) return result.value;
      const delay = this.#retryDelay(result.error, attempt);
      if (delay === undefined) throw result.error;
      await this.#clock.sleep(delay);
    }
  }

  async #attempt<T>(call: () => Promise<T>): Promise<{ ok: true; value: T } | { ok: false; error: ProviderError }> {
    this.#breaker.ensureCallable();
    try {
      if (this.#policy.quota) await consumeQuota(this.service, this.#policy.quota, this.#quotaStore, this.#clock);
      await this.#limiter.acquire();
      this.#calls += 1;
      const value = await call();
      this.#breaker.recordSuccess();
      return { ok: true, value };
    } catch (thrown) {
      const error = asProviderError(this.service, thrown);
      this.#failures += 1;
      this.#lastFailure = { at: new Date(this.#clock.now()).toISOString(), kind: error.kind, message: error.message };
      if (countsAgainstHealth(error)) this.#breaker.recordFailure();
      else this.#breaker.recordNeutral();
      return { ok: false, error };
    }
  }

  #retryDelay(error: ProviderError, attempt: number): number | undefined {
    if (attempt >= this.#policy.maxAttempts || !isRetryable(error)) return undefined;
    const backoff = this.#policy.baseDelayMs * 2 ** (attempt - 1);
    const delay = error.retryAfterMs ?? backoff;
    return delay <= this.#policy.maxDelayMs ? delay : undefined;
  }
}

/** One gate per external service, created on first use from the configured policies. */
export class GateRegistry {
  readonly #policies: Readonly<Record<string, GatePolicy>>;
  readonly #deps: GateDependencies;
  readonly #gates = new Map<string, ProviderGate>();

  constructor(policies: Readonly<Record<string, GatePolicy>>, deps: GateDependencies = {}) {
    this.#policies = policies;
    this.#deps = deps;
  }

  /** Status of every gate used so far. */
  statuses(): Promise<GateStatus[]> {
    return Promise.all([...this.#gates.values()].map((gate) => gate.status()));
  }

  gate(service: string): ProviderGate {
    let gate = this.#gates.get(service);
    if (!gate) {
      gate = new ProviderGate(service, this.#policies[service] ?? DEFAULT_GATE_POLICY, this.#deps);
      this.#gates.set(service, gate);
    }
    return gate;
  }
}
