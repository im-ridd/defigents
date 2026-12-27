'use client';

import { useCallback, useState } from 'react';
import { errorMessage } from './passkeys.ts';

/** One call at a time from a button: whether it runs, and why the last one failed. */
export function useCall(): {
  busy: boolean;
  error: string | null;
  run: (call: () => Promise<unknown>) => void;
} {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = useCallback((call: () => Promise<unknown>): void => {
    setBusy(true);
    setError(null);
    call()
      .catch((failure: unknown) => {
        setError(errorMessage(failure));
      })
      .finally(() => {
        setBusy(false);
      });
  }, []);
  return { busy, error, run };
}
