import type { Clock } from '@defigents/providers';

/**
 * A reading that is the same for everyone (the markets, their prices), used again for a while: those
 * who ask while it is being read wait for the same answer. A failure is not kept.
 */
export class Recent<T> {
  readonly #read: () => Promise<T>;
  readonly #forMs: number;
  readonly #clock: Clock;
  #last: { readonly at: number; readonly value: Promise<T> } | undefined;

  constructor(read: () => Promise<T>, forMs: number, clock: Clock) {
    this.#read = read;
    this.#forMs = forMs;
    this.#clock = clock;
  }

  get(): Promise<T> {
    const at = this.#clock.now();
    if (this.#last !== undefined && at - this.#last.at < this.#forMs) return this.#last.value;
    const last = { at, value: this.#read() };
    this.#last = last;
    last.value.catch(() => {
      if (this.#last === last) this.#last = undefined;
    });
    return last.value;
  }
}
