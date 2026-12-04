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

/**
 * State a page gets back when the user returns to it (the user's request of 2026-12-04: "back"
 * must find the page as it was left): kept in sessionStorage, so it lasts for this tab only.
 * Any JSON value; `fallback` on the server, on a new tab, or when storage is blocked.
 */
const sessionListeners = new Set<() => void>();
/** What this page load wrote: it works even where sessionStorage is blocked. */
const written = new Map<string, string>();

function readSession(key: string): string | null {
  const own = written.get(key);
  if (own !== undefined) return own;
  try {
    return window.sessionStorage.getItem(`defigents:${key}`);
  } catch {
    return null;
  }
}

function subscribeSession(listener: () => void): () => void {
  sessionListeners.add(listener);
  return () => {
    sessionListeners.delete(listener);
  };
}

/** The same text gives back the same value: a stable object, safe in hooks' dependencies. */
const parsed = new Map<string, unknown>();
function parsedOnce<T>(text: string, fallback: T): T {
  if (!parsed.has(text)) {
    try {
      parsed.set(text, JSON.parse(text));
    } catch {
      return fallback;
    }
  }
  return parsed.get(text) as T;
}

export function usePageState<T>(key: string, fallback: T): [T, (value: T) => void] {
  const stored = useSyncExternalStore(
    subscribeSession,
    () => readSession(key),
    () => null,
  );
  const value = stored === null ? fallback : parsedOnce(stored, fallback);
  const set = useCallback(
    (next: T) => {
      const text = JSON.stringify(next);
      written.set(key, text);
      try {
        window.sessionStorage.setItem(`defigents:${key}`, text);
      } catch {
        // Storage unavailable: kept until the page is reloaded.
      }
      for (const listener of sessionListeners) listener();
    },
    [key],
  );
  return [value, set];
}
