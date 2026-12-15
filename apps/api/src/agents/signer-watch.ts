import type { Alert, SignerTrouble } from '@defigents/core';
import type { SignerState } from './signer-client.ts';

/** How often the API asks the signer for its state (ADR 0043). */
export const SIGNER_WATCH_MS = 60_000;
/** Checks in a row without an answer before the operator hears of it: a restart takes a few seconds. */
export const UNREACHABLE_CHECKS = 3;
/** The same trouble is told again after this long, while it lasts. */
export const SIGNER_ALERT_COOLDOWN_SECONDS = 6 * 3600;

export interface SignerWatchDeps {
  state: () => Promise<SignerState>;
  /** Queues the operator's alert; the cooldown keeps repeats away. */
  raise: (alert: Alert, once: { dedupKey: string; cooldownSeconds: number }) => Promise<unknown>;
  warn: (error: unknown) => void;
}

/**
 * Only the API talks to the signer, so the API watches it: after a restart the signer is locked
 * and every managed wallet stops signing until the operator unlocks it (ADR 0041).
 */
export class SignerWatch {
  readonly #deps: SignerWatchDeps;
  #misses = 0;

  constructor(deps: SignerWatchDeps) {
    this.#deps = deps;
  }

  /** One check; never throws. */
  async check(): Promise<void> {
    try {
      const trouble = await this.#trouble();
      if (trouble === undefined) return;
      await this.#deps.raise(
        { kind: 'operator.signer.locked', data: { state: trouble } },
        { dedupKey: `signer:${trouble}`, cooldownSeconds: SIGNER_ALERT_COOLDOWN_SECONDS },
      );
    } catch (error) {
      this.#deps.warn(error);
    }
  }

  async #trouble(): Promise<SignerTrouble | undefined> {
    let state: SignerState;
    try {
      state = await this.#deps.state();
    } catch {
      this.#misses += 1;
      return this.#misses === UNREACHABLE_CHECKS ? 'unreachable' : undefined;
    }
    this.#misses = 0;
    return state === 'unlocked' ? undefined : state;
  }
}

/** Checks now and then every minute; returns the function that stops it. */
export function startSignerWatch(watch: SignerWatch, intervalMs = SIGNER_WATCH_MS): () => void {
  let running = false;
  const tick = (): void => {
    if (running) return;
    running = true;
    void watch.check().finally(() => {
      running = false;
    });
  };
  tick();
  const timer = setInterval(tick, intervalMs);
  timer.unref();
  return () => {
    clearInterval(timer);
  };
}
