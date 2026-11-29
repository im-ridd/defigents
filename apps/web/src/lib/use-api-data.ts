'use client';

import { useCallback, useEffect, useState } from 'react';

export interface ApiData<T> {
  data: T | undefined;
  error: unknown;
  /** Fetches again (after a change); keeps the previous data until the new one arrives. */
  reload: () => Promise<void>;
}

/**
 * Loads data when the component mounts or `fetcher` changes. `fetcher` must be stable
 * (module-level function or `useCallback`), otherwise it would refetch on every render.
 */
export function useApiData<T>(fetcher: () => Promise<T>): ApiData<T> {
  const [state, setState] = useState<{ data?: T; error?: unknown }>({});

  useEffect(() => {
    let active = true;
    fetcher().then(
      (data) => {
        if (active) setState({ data });
      },
      (error: unknown) => {
        if (active) setState({ error });
      },
    );
    return () => {
      active = false;
    };
  }, [fetcher]);

  const reload = useCallback(async (): Promise<void> => {
    try {
      setState({ data: await fetcher() });
    } catch (error) {
      setState((previous) => ({ ...previous, error }));
    }
  }, [fetcher]);

  return { data: state.data, error: state.error, reload };
}
