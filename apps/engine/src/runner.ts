import { errorText, log } from './log.ts';
import type { WalletRef } from './store.ts';

/**
 * One wallet's work on one venue, one task at a time (ADR 0042): its sends and reconciliations never
 * overlap, so the engine never reads an order while it is sending it. Requests that come while busy
 * are merged: ten wake-ups during a send make one more round, not ten. A wallet has a runner per
 * venue (ADR 0049): one venue that answers late does not hold up the others.
 */

export type WalletTask = 'send' | 'manage' | 'reconcile';

/** Sending first (an order waiting is the user waiting), then the managed exits, then reading. */
const PRIORITY: readonly WalletTask[] = ['send', 'manage', 'reconcile'];

export interface WalletWork {
  /** True when an order or a cancel went to the venue (a quick reconciliation follows). */
  send(): Promise<boolean>;
  /** True when a managed exit placed or cancelled something (a send follows). */
  manage(): Promise<boolean>;
  /** True when it asked for cancels (a send follows). */
  reconcile(): Promise<boolean>;
}

/** Whose work it is, for the log: the wallet, and the venue when there is one. */
export interface WorkPlace {
  readonly walletId: string;
  readonly venue?: string | undefined;
}

export class WalletRunner {
  readonly ref: WalletRef;
  /** The venue it works on (its slug); undefined for work on no venue, like swaps. */
  readonly venue: string | undefined;
  readonly #work: WalletWork;
  /** False once the lease may have expired: from then on nothing more is sent. */
  readonly #leaseValid: () => boolean;
  readonly #wanted = new Set<WalletTask>();
  #running: Promise<void> | undefined;

  constructor(ref: WalletRef, work: WalletWork, leaseValid: () => boolean, venue?: string) {
    this.ref = ref;
    this.venue = venue;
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
    const task = PRIORITY.find((t) => this.#wanted.has(t));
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
        if (task === 'send') {
          if (await this.#work.send()) this.#wanted.add('reconcile');
        } else if (await this.#work[task]()) {
          this.#wanted.add('send');
        }
      } catch (error) {
        log.warn(`${task} failed`, { walletId: this.ref.walletId, venue: this.venue, error: errorText(error) });
      }
    }
  }
}

/**
 * Runs the parts of one task in order, each on its own: one that fails is logged and does not stop
 * the others (the liquidation guard keeps working when a managed exit fails). True when any did.
 */
export async function eachOf(
  at: WorkPlace,
  task: WalletTask,
  parts: readonly (() => Promise<boolean>)[],
): Promise<boolean> {
  let any = false;
  for (const part of parts) {
    try {
      any = (await part()) || any;
    } catch (error) {
      log.warn(`${task} failed`, { ...at, error: errorText(error) });
    }
  }
  return any;
}
