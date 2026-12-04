'use client';

import { useCallback, useSyncExternalStore } from 'react';

/**
 * Per-viewer display preferences kept in localStorage: conveniences only, so a private window or
 * blocked storage simply falls back to the default.
 */
const listeners = new Set<() => void>();

function read(key: string): string | null {
  try {
    return window.localStorage.getItem(`defigents:${key}`);
  } catch {
    return null;
  }
}

function write(key: string, value: string): void {
  try {
    window.localStorage.setItem(`defigents:${key}`, value);
  } catch {
    // Storage unavailable: the choice lasts until the page is reloaded.
  }
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** A boolean preference; `fallback` applies on the server and when nothing is stored. */
export function useFlagPreference(key: string, fallback: boolean): [boolean, (value: boolean) => void] {
  const stored = useSyncExternalStore(
    subscribe,
    () => read(key),
    () => null,
  );
  const set = useCallback(
    (value: boolean) => {
      write(key, String(value));
    },
    [key],
  );
  return [stored === null ? fallback : stored === 'true', set];
}

/** One of a few string choices; anything else stored (an old value) falls back. */
export function useChoicePreference<T extends string>(
  key: string,
  choices: readonly T[],
  fallback: T,
): [T, (value: T) => void] {
  const stored = useSyncExternalStore(
    subscribe,
    () => read(key),
    () => null,
  );
  const set = useCallback(
    (value: T) => {
      write(key, value);
    },
    [key],
  );
  const chosen = choices.find((c) => c === stored);
  return [chosen ?? fallback, set];
}
