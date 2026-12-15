import { errorText, log } from './log.ts';
import type { WalletRef } from './store.ts';

/**
 * One wallet's work, one task at a time (ADR 0042): sends and reconciliations of the same wallet
 * never overlap, so the engine never reads an order while it is sending it. Requests that come while
 * busy are merged: ten wake-ups during a send make one more round, not ten.
 */

export type WalletTask = 'send' | 'reconcile';

export interface WalletWork {
  /** True when an order or a cancel went to the venue (a quick reconciliation follows). */
  send(): Promise<boolean>;
  reconcile(): Promise<void>;
}

export class WalletRunner {
  readonly ref: WalletRef;
  readonly #work: WalletWork;
  /** False once the lease may have expired: from then on nothing more is sent. */
  readonly #leaseValid: () => boolean;
  readonly #wanted = new Set<WalletTask>();
  #running: Promise<void> | undefined;

  constructor(ref: WalletRef, work: WalletWork, leaseValid: () => boolean) {
    this.ref = ref;
    this.#work = work;
    this.#leaseValid = leaseValid;
  }

  request(task: WalletTask): void {
    this.#wanted.add(task);
    this.#running ??= this.#loop().finally(() => {
      this.#running = undefined;
    });
  }

  /** Resolves when the work in progress is over. */
  async idle(): Promise<void> {
    await this.#running;
  }

  #next(): WalletTask | undefined {
    // Sending first: an order waiting is the user waiting.
    const task = this.#wanted.has('send') ? 'send' : this.#wanted.values().next().value;
    if (task !== undefined) this.#wanted.delete(task);
    return task;
  }

  async #loop(): Promise<void> {
    for (let task = this.#next(); task !== undefined; task = this.#next()) {
      if (!this.#leaseValid()) {
        this.#wanted.clear();
        return;
      }
      try {
        if (task === 'reconcile') await this.#work.reconcile();
        else if (await this.#work.send()) this.#wanted.add('reconcile');
      } catch (error) {
        log.warn(`${task} failed`, { walletId: this.ref.walletId, error: errorText(error) });
      }
    }
  }
}
