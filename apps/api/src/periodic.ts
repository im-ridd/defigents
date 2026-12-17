/** Something the API looks at now and then (the signer, the backups); `check` never throws. */
export interface PeriodicCheck {
  check(): Promise<void>;
}

/**
 * Checks now and then every `intervalMs`, never two at once; returns the function that stops it.
 * The timer does not keep the process alive.
 */
export function startPeriodic(watch: PeriodicCheck, intervalMs: number): () => void {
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
