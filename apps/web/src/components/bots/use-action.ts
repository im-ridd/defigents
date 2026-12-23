'use client';

import { useCallback, useState } from 'react';
import { errorMessage } from '@/lib/passkeys.ts';

export interface Action {
  readonly busy: boolean;
  readonly failure: string | null;
  /** Runs one change at a time: busy until it ends, its refusal kept to show. */
  readonly act: (action: () => Promise<unknown>) => void;
}

/** A change asked with a button: whether it is going, why it failed, and what follows once done. */
export function useAction(onDone?: () => void): Action {
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const act = useCallback(
    (action: () => Promise<unknown>): void => {
      setBusy(true);
      setFailure(null);
      action()
        .then(() => onDone?.())
        .catch((reason: unknown) => {
          setFailure(errorMessage(reason));
        })
        .finally(() => {
          setBusy(false);
        });
    },
    [onDone],
  );
  return { busy, failure, act };
}
