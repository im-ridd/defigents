'use client';

import { useCallback, useEffect, useState } from 'react';

/**
 * Calls `tick` every `ms` while `active` and the page is in view, and once more as soon as it comes
 * back into view. A tick still running is not overlapped: the next one waits for its turn.
 */
export function usePoll(tick: () => Promise<unknown>, ms: number, active: boolean): void {
  useEffect(() => {
    if (!active) return undefined;
    let running = false;
    const run = (): void => {
      if (running || document.visibilityState !== 'visible') return;
      running = true;
      tick()
        .catch(() => undefined)
        .finally(() => {
          running = false;
        });
    };
    const timer = setInterval(run, ms);
    document.addEventListener('visibilitychange', run);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', run);
    };
  }, [tick, ms, active]);
}

/**
 * Reloads now and twice more later: what the worker reads after a change (a send, a swap, a
 * receive) lands a few seconds after it is asked. A new change takes the place of the later reloads
 * of the one before; they stop when the component goes.
 * `afterMs` must be stable (a module constant).
 */
export function useReloadSoon(reload: () => Promise<unknown>, afterMs: readonly number[]): () => void {
  const timers = useTimers();
  return useCallback((): void => {
    reload().catch(() => undefined);
    for (const timer of timers) clearTimeout(timer);
    timers.clear();
    for (const ms of afterMs) {
      timers.add(
        setTimeout(() => {
          reload().catch(() => undefined);
        }, ms),
      );
    }
  }, [reload, afterMs, timers]);
}

/** A set of timers cleared when the component unmounts. */
function useTimers(): Set<ReturnType<typeof setTimeout>> {
  // One set for the component's life, kept outside React state: adding a timer must not re-render.
  const [timers] = useState(() => new Set<ReturnType<typeof setTimeout>>());
  useEffect(
    () => () => {
      for (const timer of timers) clearTimeout(timer);
      timers.clear();
    },
    [timers],
  );
  return timers;
}
