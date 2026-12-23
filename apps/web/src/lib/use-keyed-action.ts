'use client';

import { useState } from 'react';
import { errorMessage } from './passkeys.ts';

export type Act = (key: string, action: () => Promise<unknown>) => void;

export interface KeyedAction {
  /** The action that runs now, by the key it was started with. */
  readonly busy: string | null;
  readonly error: string | null;
  readonly act: Act;
}

/** Runs one of a page's actions with a busy marker and its error, then `after`, however it went. */
export function useKeyedAction(after: () => Promise<unknown>): KeyedAction {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const act: Act = (key, action) => {
    setBusy(key);
    setError(null);
    action()
      .catch((failure: unknown) => {
        setError(errorMessage(failure));
      })
      .finally(() => {
        setBusy(null);
        after().catch(() => undefined);
      });
  };
  return { busy, error, act };
}
