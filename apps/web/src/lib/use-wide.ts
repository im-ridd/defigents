'use client';

import { useSyncExternalStore } from 'react';

/** `--breakpoint-nav` of the theme: from here the side menu is there, with the tabs of the open section. */
const WIDE = '(min-width: 56.25rem)';

function subscribe(onChange: () => void): () => void {
  const query = window.matchMedia(WIDE);
  query.addEventListener('change', onChange);
  return () => {
    query.removeEventListener('change', onChange);
  };
}

/**
 * Whether the side menu is on the screen. Only for a page made of different parts on a phone and on a
 * computer; where only the layout changes, the `nav:` classes are enough.
 */
export function useWide(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => window.matchMedia(WIDE).matches,
    () => true,
  );
}
