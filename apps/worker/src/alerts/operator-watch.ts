import type {
  JobFailingAlert,
  ProviderQuotaAlert,
  SwapGasAlert,
  SwapProviderPausedAlert,
  SwapRequestKind,
} from '@defigents/core';
import type { AlertOnce } from '@defigents/db';
import type { GateStatus } from '@defigents/providers';

/**
 * What the worker tells the operator about itself (ADR 0043): jobs that keep failing and providers
 * whose budget is used up. Pure: the caller raises the alerts it returns; the database's cooldown
 * keeps a long outage from repeating the same alert.
 */

/** Failures in a row before the operator hears about a job. */
export const FAILURE_STREAK = 3;
const SIX_HOURS = 6 * 3600;

export interface OperatorAlert<A> {
  readonly alert: A;
  readonly once: AlertOnce;
}

/** Failures in a row of each job, by name (a job run for many wallets shares one streak). */
export class FailureStreaks {
  readonly #streaks = new Map<string, number>();

  /** Notes a finished run; returns the alert to raise at every `FAILURE_STREAK` failures in a row. */
  record(run: {
    readonly job: string;
    readonly queue: string;
    readonly ok: boolean;
    readonly error: string | null;
  }): OperatorAlert<JobFailingAlert> | undefined {
    if (run.ok) {
      this.#streaks.delete(run.job);
      return undefined;
    }
    const failures = (this.#streaks.get(run.job) ?? 0) + 1;
    this.#streaks.set(run.job, failures);
    if (failures % FAILURE_STREAK !== 0) return undefined;
    return {
      alert: {
        kind: 'operator.job.failing',
        data: { job: run.job, queue: run.queue, failures, error: (run.error ?? 'no reason given').slice(0, 300) },
      },
      once: { dedupKey: `job:${run.job}`, cooldownSeconds: SIX_HOURS },
    };
  }
}

const QUOTA_COOLDOWN: Readonly<Record<'day' | 'month', number>> = { day: 12 * 3600, month: 7 * 24 * 3600 };

/** One alert for each budget period a provider has used up. */
export function quotaAlerts(providers: readonly GateStatus[]): OperatorAlert<ProviderQuotaAlert>[] {
  return providers.flatMap((p) =>
    p.quota
      .filter((q) => q.limit > 0 && q.used >= q.limit)
      .map((q) => ({
        alert: {
          kind: 'operator.provider.quota' as const,
          data: { provider: p.service, period: q.period, used: q.used, limit: q.limit },
        },
        once: { dedupKey: `quota:${p.service}:${q.period}`, cooldownSeconds: QUOTA_COOLDOWN[q.period] },
      })),
  );
}

/** A provider of the Swap page that is now left out for a while. */
export function swapPausedAlert(provider: string, kind: SwapRequestKind): OperatorAlert<SwapProviderPausedAlert> {
  return {
    alert: { kind: 'operator.swap.paused', data: { provider, opening: kind === 'open' } },
    once: { dedupKey: `swap-provider:${provider}`, cooldownSeconds: SIX_HOURS },
  };
}

export function swapGasAlert(network: string, empty: boolean): OperatorAlert<SwapGasAlert> {
  return {
    alert: { kind: 'operator.swap.gas', data: { network, empty } },
    once: { dedupKey: `swap-gas:${network}:${empty ? 'empty' : 'low'}`, cooldownSeconds: SIX_HOURS },
  };
}
