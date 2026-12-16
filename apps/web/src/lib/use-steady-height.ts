'use client';

import { useCallback } from 'react';

/** Below this the content of a tab never shrinks, so a loading line is not a strip. */
export const STEADY_FLOOR = '20rem';
/** Room for the header and the tabs over the content, when it fills the screen. */
const SCREEN_LESS = '7rem';

/**
 * The least height of tabbed content: the tallest it has been, but never more than a screen. With
 * the tabs on screen, the content under them then always reaches the bottom of the screen, so
 * switching to a shorter tab never pulls the page up (the jump the user saw on Activity and Sends).
 */
export function steadyMinHeight(tallestPx: number): string {
  return `max(${STEADY_FLOOR}, min(${String(Math.ceil(tallestPx))}px, calc(100svh - ${SCREEN_LESS})))`;
}

/**
 * A callback ref for the element holding the tabs' content: it remembers the tallest height seen
 * and keeps it as the element's least height (see `steadyMinHeight`).
 */
export function useSteadyHeight(): (element: HTMLElement | null) => (() => void) | undefined {
  return useCallback((element: HTMLElement | null) => {
    if (!element || typeof ResizeObserver === 'undefined') return undefined;
    let tallest = 0;
    const observer = new ResizeObserver(() => {
      const height = element.getBoundingClientRect().height;
      if (height <= tallest) return;
      tallest = height;
      element.style.minHeight = steadyMinHeight(tallest);
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, []);
}
