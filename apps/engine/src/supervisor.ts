import { errorText, log } from './log.ts';
import type { WalletRunner } from './runner.ts';
import type { WalletRef } from './store.ts';

/**
 * The engine's wallets (ADR 0042): it holds a lease on each one it serves and renews them all
 * together; a wallet whose lease is not renewed in time is left alone, so two engines never send
 * for the same wallet. Wakes the wallets when an order comes, every few seconds anyway, every second
 * for the managed exits, and for a reconciliation on its own clock.
 */

export interface LeaseStore {
  claim(holder: string, ttlSeconds: number): Promise<readonly WalletRef[]>;
  release(holder: string): Promise<number>;
}

export interface SupervisorOptions {
  readonly holder: string;
  readonly leases: LeaseStore;
  readonly runnerOf: (ref: WalletRef, leaseValid: () => boolean) => WalletRunner;
  readonly now?: () => number;
  readonly ttlSeconds?: number;
  readonly claimEveryMs?: number;
  /** New orders are found this often even without a wake-up. */
  readonly pollMs?: number;
  /** Managed exits look at the price this often. */
  readonly manageMs?: number;
  readonly reconcileMs: number;
}

const TTL_SECONDS = 60;
const CLAIM_EVERY_MS = 20_000;
const POLL_MS = 5_000;
const MANAGE_MS = 1_000;
/** Sending stops this long before the lease ends: a send in progress has time to finish. */
const SAFETY_MS = 15_000;

export class Supervisor {
  readonly #options: SupervisorOptions;
  readonly #now: () => number;
  readonly #ttlMs: number;
  readonly #runners = new Map<string, WalletRunner>();
  readonly #timers: NodeJS.Timeout[] = [];
  /** When the last claim that succeeded started: every lease held runs from then. */
  #claimedAt = Number.NEGATIVE_INFINITY;
  #claiming: Promise<void> | undefined;
  #stopped = false;

  constructor(options: SupervisorOptions) {
    this.#options = options;
    this.#now = options.now ?? Date.now;
    this.#ttlMs = (options.ttlSeconds ?? TTL_SECONDS) * 1000;
  }

  /** Wallets served now. */
  wallets(): readonly WalletRef[] {
    return [...this.#runners.values()].map((r) => r.ref);
  }

  leaseValid(walletId: string): boolean {
    return !this.#stopped && this.#runners.has(walletId) && this.#now() < this.#claimedAt + this.#ttlMs - SAFETY_MS;
  }

  async start(): Promise<void> {
    await this.claim();
    this.reconcileAll();
    const every = (ms: number, task: () => void): void => {
      this.#timers.push(setInterval(task, ms));
    };
    every(this.#options.claimEveryMs ?? CLAIM_EVERY_MS, () => void this.claim());
    every(this.#options.pollMs ?? POLL_MS, () => {
      for (const runner of this.#runners.values()) runner.request('send');
    });
    every(this.#options.manageMs ?? MANAGE_MS, () => {
      for (const runner of this.#runners.values()) runner.request('manage');
    });
    every(this.#options.reconcileMs, () => {
      this.reconcileAll();
    });
  }

  /** Takes or renews the leases; wallets lost to another engine (or gone) are dropped. */
  async claim(): Promise<void> {
    if (this.#stopped) return;
    this.#claiming ??= this.#claim().finally(() => {
      this.#claiming = undefined;
    });
    await this.#claiming;
  }

  async #claim(): Promise<void> {
    const startedAt = this.#now();
    let held: readonly WalletRef[];
    try {
      held = await this.#options.leases.claim(this.#options.holder, this.#ttlMs / 1000);
    } catch (error) {
      // The leases run out on their own: `leaseValid` stops the sends in time.
      log.warn('lease renewal failed', { error: errorText(error) });
      return;
    }
    if (this.#stopped) return;
    this.#claimedAt = startedAt;
    const ids = new Set(held.map((w) => w.walletId));
    for (const id of this.#runners.keys()) if (!ids.has(id)) this.#runners.delete(id);
    for (const ref of held) {
      if (this.#runners.has(ref.walletId)) continue;
      const runner = this.#options.runnerOf(ref, () => this.leaseValid(ref.walletId));
      this.#runners.set(ref.walletId, runner);
      runner.request('reconcile');
      runner.request('send');
    }
  }

  /** An order of this wallet waits (the API's wake-up). */
  wake(walletId: string): void {
    this.#runners.get(walletId)?.request('send');
  }

  /** Every wallet reads the venue again (on the clock, and after the price stream comes back). */
  reconcileAll(): void {
    for (const runner of this.#runners.values()) runner.request('reconcile');
  }

  /** Stops taking work, waits for the work in progress, gives the leases back. */
  async stop(): Promise<void> {
    this.#stopped = true;
    for (const timer of this.#timers) clearInterval(timer);
    await this.#claiming;
    await Promise.all([...this.#runners.values()].map((r) => r.idle()));
    this.#runners.clear();
    await this.#options.leases.release(this.#options.holder);
  }
}
