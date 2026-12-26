/**
 * When the server says "too many requests", every reading waits until it takes them again: the page
 * keeps what it shows, instead of asking more and showing errors.
 */

/** The server's window is a minute: longer than that is not waited for. */
const MAX_WAIT_MS = 60_000;
/** When the server does not say how long. */
const USUAL_WAIT_MS = 5000;

export class Hold {
  #until = 0;
  readonly #now: () => number;

  constructor(now: () => number = Date.now) {
    this.#now = now;
  }

  /** The server refused one: `retryAfter` is its header, in seconds. */
  start(retryAfter: string | null): void {
    const seconds = Number(retryAfter ?? Number.NaN);
    const wait = Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : USUAL_WAIT_MS;
    this.#until = Math.max(this.#until, this.#now() + Math.min(wait, MAX_WAIT_MS));
  }

  /** Resolves once requests may leave. */
  async over(): Promise<void> {
    for (let left = this.#until - this.#now(); left > 0; left = this.#until - this.#now()) {
      await new Promise((resolve) => {
        setTimeout(resolve, left);
      });
    }
  }
}
