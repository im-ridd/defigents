'use client';

import { useEffect, useRef } from 'react';

/** Reads again each time a value changes, not when it first shows. */
export function useReloadOnChange(value: unknown, reload: () => Promise<void>): void {
  const seen = useRef(value);
  useEffect(() => {
    if (value === seen.current) return;
    seen.current = value;
    void reload();
  }, [value, reload]);
}
