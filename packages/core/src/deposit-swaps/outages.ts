/**
 * The services and routes that stop answering leave the choice by themselves (ADR 0063): after a few outages in
 * a row one is not asked for a while, then the next request tries it again. A refusal ("too small", "no route")
 * is an answer, never an outage.
 */

/** Outages in a row before a provider is left out. */
export const SWAP_OUTAGES_TO_PAUSE = 3;
export const SWAP_PAUSE_MINUTES = 5;
const PAUSE_MS = SWAP_PAUSE_MINUTES * 60_000;

/** A provider may quote and still not open a swap: the two are counted apart. */
export type SwapRequestKind = 'quote' | 'open';
const KINDS: readonly SwapRequestKind[] = ['quote', 'open'];

interface Streak {
  readonly outages: number;
  /** Milliseconds; undefined until it is left out. */
  readonly pausedUntil: number | undefined;
}

export class SwapOutages {
  readonly #now: () => number;
  readonly #streaks = new Map<string, Streak>();

  constructor(now: () => number) {
    this.#now = now;
  }

  /** Whether the provider is left out right now. */
  paused(provider: string): boolean {
    return KINDS.some((kind) => {
      const until = this.#streaks.get(`${kind} ${provider}`)?.pausedUntil;
      return until !== undefined && this.#now() < until;
    });
  }

  answered(provider: string, kind: SwapRequestKind): void {
    this.#streaks.delete(`${kind} ${provider}`);
  }

  /**
   * True when this outage is the one that leaves the provider out. One that fails again when it is tried after
   * the pause is left out again, without being news.
   */
  failed(provider: string, kind: SwapRequestKind): boolean {
    const key = `${kind} ${provider}`;
    const outages = (this.#streaks.get(key)?.outages ?? 0) + 1;
    const pausedUntil = outages < SWAP_OUTAGES_TO_PAUSE ? undefined : this.#now() + PAUSE_MS;
    this.#streaks.set(key, { outages, pausedUntil });
    return outages === SWAP_OUTAGES_TO_PAUSE;
  }
}
