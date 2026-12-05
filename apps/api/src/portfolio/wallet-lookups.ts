import {
  accountsExistResult,
  LOOKUP_JOB,
  resolveNameResult,
  traderAccountResult,
  type AccountsExistResult,
  type ResolveNameResult,
  type TraderAccountResult,
} from '@defigents/jobs';
import type { Queue, QueueEvents } from 'bullmq';
import type { z } from 'zod';

/**
 * Lookups that need a provider, answered by the worker, which holds the keys (ADR 0016).
 * `undefined` means "could not check" (no worker, timeout, outage): callers fall back gracefully.
 */
export interface WalletLookups {
  resolveName(name: string): Promise<ResolveNameResult | undefined>;
  accountsExist(name: string): Promise<AccountsExistResult | undefined>;
  /** A trader's Hyperliquid account now, for the page of someone not followed (ADR 0032). */
  traderAccount(address: string): Promise<TraderAccountResult | undefined>;
}

/** The user is waiting on the form: past this, the API answers without the lookup. */
const LOOKUP_TIMEOUT_MS = 8000;
/** Results stay a few minutes in Valkey, long enough for `waitUntilFinished` to read them. */
const KEEP = { age: 300 } as const;

export class QueueWalletLookups implements WalletLookups {
  readonly #queue: Queue;
  readonly #events: QueueEvents;
  readonly #onError: (error: unknown) => void;

  constructor(queue: Queue, events: QueueEvents, onError: (error: unknown) => void) {
    this.#queue = queue;
    this.#events = events;
    this.#onError = onError;
  }

  resolveName(name: string): Promise<ResolveNameResult | undefined> {
    return this.#ask(LOOKUP_JOB.resolveName, { name }, resolveNameResult);
  }

  accountsExist(name: string): Promise<AccountsExistResult | undefined> {
    return this.#ask(LOOKUP_JOB.accountsExist, { name }, accountsExistResult);
  }

  traderAccount(address: string): Promise<TraderAccountResult | undefined> {
    return this.#ask(LOOKUP_JOB.traderAccount, { address }, traderAccountResult);
  }

  async #ask<T extends z.ZodType>(job: string, data: unknown, schema: T): Promise<z.infer<T> | undefined> {
    try {
      const added = await this.#queue.add(job, data, { attempts: 1, removeOnComplete: KEEP, removeOnFail: KEEP });
      const result: unknown = await added.waitUntilFinished(this.#events, LOOKUP_TIMEOUT_MS);
      return schema.parse(result);
    } catch (error) {
      this.#onError(error);
      return undefined;
    }
  }
}

/** Without Valkey (tests, quick local runs) nothing can be checked. */
export const noWalletLookups: WalletLookups = {
  resolveName: () => Promise.resolve(undefined),
  accountsExist: () => Promise.resolve(undefined),
  traderAccount: () => Promise.resolve(undefined),
};
