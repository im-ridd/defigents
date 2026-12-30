'use client';

import { useSearchParams } from 'next/navigation';
import { useCallback, useState } from 'react';

/**
 * The tab of a page, kept in its address (`/agents?tab=wallets`): a link opens it, also while the page
 * is already open (the side menu), and coming back finds it. A tap changes it at once, without waiting
 * for a navigation: the address follows with `history.replaceState`, which Next keeps in step with the params.
 */
export function useAddressTab<T extends string>(read: (value: string | null) => T): [T, (next: T) => void] {
  const linked = read(useSearchParams().get('tab'));
  const [tab, setShown] = useState(linked);
  const [seen, setSeen] = useState(linked);
  if (linked !== seen) {
    setSeen(linked);
    setShown(linked);
  }
  const choose = useCallback((next: T) => {
    setShown(next);
    const query = new URLSearchParams(window.location.search);
    query.set('tab', next);
    window.history.replaceState(null, '', `?${query.toString()}`);
  }, []);
  return [tab, choose];
}
