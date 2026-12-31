'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

/** How long a button says that it copied. */
const COPIED_MS = 1500;

/** Copies a text; `copied` is true for a moment after it worked. */
export function useCopy(text: string): { copied: boolean; copy: () => void } {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(
    () => () => {
      clearTimeout(timer.current);
    },
    [],
  );
  const copy = useCallback((): void => {
    // Without the permission nothing was copied, and the button goes on saying so.
    navigator.clipboard.writeText(text).then(
      () => {
        setCopied(true);
        clearTimeout(timer.current);
        timer.current = setTimeout(() => {
          setCopied(false);
        }, COPIED_MS);
      },
      () => undefined,
    );
  }, [text]);
  return { copied, copy };
}
