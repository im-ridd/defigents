'use client';

import { useCallback, useEffect, useState } from 'react';
import { askAgain, forgetInFlight, shareInFlight } from './in-flight.ts';

export interface ApiData<T> {
  data: T | undefined;
  error: unknown;
  /** Fetches again (after a change); keeps the previous data until the new one arrives. */
  reload: () => Promise<void>;
}

/**
 * Last answer of each keyed request, in memory only (gone with the tab, cleared at sign-out):
 * coming back to a page shows it at once while the fresh answer loads.
 */
const cache = new Map<string, unknown>();

export function clearApiCache(): void {
  cache.clear();
  forgetInFlight();
}

/** Every mounted `useApiData`, so the refresh button can reload what the page shows. */
const reloaders = new Set<() => Promise<void>>();

/** Fetches again everything the page shows (after the worker read fresh data). */
export async function reloadAllData(): Promise<void> {
  await Promise.all([...reloaders].map((reload) => reload()));
}

/** Cache key of a request: its name and parameters (undefined ones included as empty). */
export function cacheKey(...parts: readonly (string | number | boolean | undefined)[]): string {
  return parts.map((p) => (p === undefined ? '' : String(p))).join('|');
}

function peek(key: string | undefined): unknown {
  return key === undefined ? undefined : cache.get(key);
}

/**
 * The mounted `useApiData` of each key: several components may show the same request (the header
 * and the page both read the wallets), and a fresh answer for one is shown by all of them.
 */
const listeners = new Map<string, Set<(data: unknown) => void>>();

function remember(key: string | undefined, data: unknown): void {
  if (key === undefined || data === undefined) return;
  cache.set(key, data);
  for (const listener of listeners.get(key) ?? []) listener(data);
}

function listen(key: string, listener: (data: unknown) => void): () => void {
  const set = listeners.get(key) ?? new Set();
  set.add(listener);
  listeners.set(key, set);
  return () => {
    set.delete(listener);
    if (set.size === 0 && listeners.get(key) === set) listeners.delete(key);
  };
}

/**
 * Loads data when the component mounts or `fetcher` changes. `fetcher` must be stable
 * (module-level function or `useCallback`), otherwise it would refetch on every render.
 * With a `key` (same parameters as the fetcher), the last answer shows at once and is refreshed,
 * and components mounted together ask once.
 */
export function useApiData<T>(fetcher: () => Promise<T>, key?: string): ApiData<T> {
  // Only this hook writes under a key, always with the fetcher's own result type.
  const [state, setState] = useState<{ data?: T | undefined; error?: unknown }>(() => ({
    data: peek(key) as T | undefined,
  }));

  useEffect(() => {
    let active = true;
    const hit = peek(key) as T | undefined;
    if (hit !== undefined) setState({ data: hit });
    shareInFlight(key, fetcher).then(
      (data) => {
        remember(key, data);
        if (active) setState({ data });
      },
      (error: unknown) => {
        // The last answer, when there is one, still shows.
        if (active) setState(hit === undefined ? { error } : { data: hit, error });
      },
    );
    return () => {
      active = false;
    };
  }, [fetcher, key]);

  const reload = useCallback(async (): Promise<void> => {
    try {
      const data = await askAgain(key, fetcher);
      remember(key, data);
      setState({ data });
    } catch (error) {
      setState((previous) => ({ ...previous, error }));
    }
  }, [fetcher, key]);

  // Same key, same result type: the answer another component fetched is this one's too.
  useEffect(
    () =>
      key === undefined
        ? undefined
        : listen(key, (data) => {
            setState({ data: data as T });
          }),
    [key],
  );

  useEffect(() => {
    reloaders.add(reload);
    return () => {
      reloaders.delete(reload);
    };
  }, [reload]);

  return { data: state.data, error: state.error, reload };
}
