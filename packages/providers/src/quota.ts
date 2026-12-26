import type { Clock } from './clock.ts';
import { ProviderError } from './errors.ts';

/** Budget of calls for a provider, in UTC days and months (e.g. Zerion's free plan: 2,000 calls a day). */
export interface QuotaLimits {
  readonly perDay?: number | undefined;
  readonly perMonth?: number | undefined;
}

/**
 * Persistent counters. `tryConsume` takes one unit if the counter is below `limit` and returns
 * whether it did; the counter disappears at `expiresAtMs`. The worker uses a Valkey store, so
 * restarts do not reset budgets.
 */
export interface QuotaStore {
  tryConsume(key: string, limit: number, expiresAtMs: number): Promise<boolean>;
  /** Units taken so far under a key (0 once it expired): what the admin page shows. */
  used(key: string): Promise<number>;
}

export class MemoryQuotaStore implements QuotaStore {
  readonly #clock: Clock;
  readonly #counters = new Map<string, { count: number; expiresAtMs: number }>();

  constructor(clock: Clock) {
    this.#clock = clock;
  }

  tryConsume(key: string, limit: number, expiresAtMs: number): Promise<boolean> {
    const current = this.#counters.get(key);
    const live = current !== undefined && current.expiresAtMs > this.#clock.now() ? current : undefined;
    const count = live?.count ?? 0;
    if (count >= limit) return Promise.resolve(false);
    this.#counters.set(key, { count: count + 1, expiresAtMs: live?.expiresAtMs ?? expiresAtMs });
    return Promise.resolve(true);
  }

  used(key: string): Promise<number> {
    const current = this.#counters.get(key);
    return Promise.resolve(current !== undefined && current.expiresAtMs > this.#clock.now() ? current.count : 0);
  }
}

interface Period {
  key: string;
  limit: number;
  endsAtMs: number;
}

function periods(provider: string, limits: QuotaLimits, nowMs: number): Period[] {
  const now = new Date(nowMs);
  const year = now.getUTCFullYear();
  const month = now.getUTCMonth();
  const day = now.getUTCDate();
  const out: Period[] = [];
  if (limits.perDay !== undefined) {
    const stamp = now.toISOString().slice(0, 10);
    out.push({ key: `quota:${provider}:day:${stamp}`, limit: limits.perDay, endsAtMs: Date.UTC(year, month, day + 1) });
  }
  if (limits.perMonth !== undefined) {
    const stamp = now.toISOString().slice(0, 7);
    out.push({
      key: `quota:${provider}:month:${stamp}`,
      limit: limits.perMonth,
      endsAtMs: Date.UTC(year, month + 1, 1),
    });
  }
  return out;
}

export interface QuotaUsage {
  readonly period: 'day' | 'month';
  readonly used: number;
  readonly limit: number;
}

/** How much of each budget period of the provider is used now. */
export async function quotaUsage(
  provider: string,
  limits: QuotaLimits,
  store: QuotaStore,
  clock: Clock,
): Promise<QuotaUsage[]> {
  const out: QuotaUsage[] = [];
  for (const period of periods(provider, limits, clock.now())) {
    out.push({
      period: period.key.includes(':day:') ? 'day' : 'month',
      used: await store.used(period.key),
      limit: period.limit,
    });
  }
  return out;
}

/**
 * Takes one unit from every period of the provider, or throws `quota-exhausted`.
 * When the daily unit is taken and the monthly one is not, the daily counter stays one higher:
 * the error is on the safe side (fewer calls, never more).
 */
export async function consumeQuota(
  provider: string,
  limits: QuotaLimits,
  store: QuotaStore,
  clock: Clock,
): Promise<void> {
  const now = clock.now();
  for (const period of periods(provider, limits, now)) {
    if (!(await store.tryConsume(period.key, period.limit, period.endsAtMs))) {
      throw new ProviderError(provider, 'quota-exhausted', 'quota esaurita', { retryAfterMs: period.endsAtMs - now });
    }
  }
}
