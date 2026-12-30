'use client';

import { useCallback, useLayoutEffect, useRef } from 'react';
import { glide } from './glide.ts';

/**
 * Sideways swipes between the sections of a page on phones (Earn tabs): the content follows the
 * finger, and past a threshold the next or previous section comes in. Vertical scrolling, charts
 * and rows that scroll sideways on their own keep their touches.
 */

/** Movement before the gesture is read as sideways or vertical. */
const LOCK_PX = 12;
/** Sideways only when clearly more sideways than vertical. */
const SIDEWAYS_RATIO = 1.2;
/** Distance that switches section: a sixth of the width, at most 60px (the user found 80 too long). */
const MAX_THRESHOLD_PX = 60;
/** A quick flick switches from this distance on, whatever its length. */
const FLICK_PX = 25;
/** Speed of a flick, in pixels per millisecond. */
const FLICK_SPEED = 0.35;

export type SwipeStep = 1 | -1;

/** Which way the gesture goes once it moved enough: `x` sideways, `y` vertical, null still undecided. */
export function swipeAxis(dx: number, dy: number): 'x' | 'y' | null {
  if (Math.abs(dx) < LOCK_PX && Math.abs(dy) < LOCK_PX) return null;
  return Math.abs(dx) > Math.abs(dy) * SIDEWAYS_RATIO ? 'x' : 'y';
}

/**
 * At the end of a sideways gesture: the next section (finger to the left), the previous one, or
 * none. Far enough, or a quick flick: `ms` is how long the finger moved.
 */
export function swipeStep(dx: number, width: number, ms = Number.POSITIVE_INFINITY): SwipeStep | null {
  const far = Math.abs(dx) >= Math.min(MAX_THRESHOLD_PX, width / 6);
  const flick = Math.abs(dx) >= FLICK_PX && Math.abs(dx) / Math.max(ms, 1) >= FLICK_SPEED;
  if (!far && !flick) return null;
  return dx < 0 ? 1 : -1;
}

/**
 * Touches that belong to something else: charts, rows scrolling sideways, form fields, and panels
 * over the page (a dialog sits inside the section in the DOM: a swipe on it must not change section
 * behind it).
 */
export const OWN_GESTURES = 'svg, input, select, textarea, dialog, .overflow-x-auto, [data-no-swipe]';

interface Gesture {
  readonly x: number;
  readonly y: number;
  /** When the finger touched down, for the speed of a flick. */
  readonly at: number;
  dx: number;
  axis: 'x' | 'y' | null;
}

/** A change of section not seen after this long is not coming: the content goes back to its place. */
const CHANGE_WAIT_MS = 1000;

/**
 * A callback ref for the element that follows the finger. `onStep` changes the section and says
 * whether there was one to go to (none past the first or the last): if not, the content goes back to
 * its place. If there was, it waits where the finger left it until the new section is there (`shown`
 * changes), which then comes in from its side: changing the content first would show the old one
 * jumping back.
 */
export function useSwipe(
  onStep: (step: SwipeStep) => boolean,
  shown: string,
  /** How far the finger went, as a share of the width (negative: toward the next section); 0 when it goes back. */
  onDrag?: (share: number) => void,
): (element: HTMLElement | null) => (() => void) | undefined {
  const step = useRef(onStep);
  const drag = useRef(onDrag);
  /** Brings the new section in, while one is awaited after a swipe. */
  const enter = useRef<(() => void) | null>(null);
  // The latest handlers, read during a gesture (the listeners stay attached between renders).
  useLayoutEffect(() => {
    step.current = onStep;
    drag.current = onDrag;
  });
  useLayoutEffect(() => {
    enter.current?.();
  }, [shown]);
  return useCallback((element: HTMLElement | null) => {
    if (!element) return undefined;
    let gesture: Gesture | null = null;
    let rest: (() => void) | undefined;
    let late: number | undefined;
    const settle = (from: number): void => {
      window.clearTimeout(late);
      enter.current = null;
      rest?.();
      rest = glide(element, from);
    };
    const start = (event: TouchEvent): void => {
      const touch = event.touches[0];
      const target = event.target instanceof Element ? event.target : null;
      gesture =
        event.touches.length === 1 && touch && !target?.closest(OWN_GESTURES)
          ? { x: touch.clientX, y: touch.clientY, at: event.timeStamp, dx: 0, axis: null }
          : null;
    };
    const move = (event: TouchEvent): void => {
      const touch = event.touches[0];
      if (!gesture || !touch) return;
      gesture.dx = touch.clientX - gesture.x;
      gesture.axis ??= swipeAxis(gesture.dx, touch.clientY - gesture.y);
      if (gesture.axis !== 'x') return;
      // Sideways: the page must not scroll, the content follows the finger.
      event.preventDefault();
      rest?.();
      element.style.transform = `translateX(${String(gesture.dx)}px)`;
      drag.current?.(gesture.dx / Math.max(element.clientWidth, 1));
    };
    const end = (event: TouchEvent): void => {
      const done = gesture;
      gesture = null;
      if (done?.axis !== 'x') return;
      const back = (): void => {
        settle(done.dx);
        drag.current?.(0);
      };
      const next = swipeStep(done.dx, element.clientWidth, event.timeStamp - done.at);
      if (next === null) {
        back();
        return;
      }
      // Side by side with the section that leaves, as wide as the window they are seen through.
      const width = element.parentElement?.clientWidth ?? element.clientWidth;
      window.clearTimeout(late);
      enter.current = () => {
        settle(done.dx + next * width);
      };
      if (step.current(next)) late = window.setTimeout(back, CHANGE_WAIT_MS);
      else back();
    };
    element.addEventListener('touchstart', start, { passive: true });
    element.addEventListener('touchmove', move, { passive: false });
    element.addEventListener('touchend', end);
    element.addEventListener('touchcancel', end);
    return () => {
      window.clearTimeout(late);
      enter.current = null;
      rest?.();
      element.removeEventListener('touchstart', start);
      element.removeEventListener('touchmove', move);
      element.removeEventListener('touchend', end);
      element.removeEventListener('touchcancel', end);
    };
  }, []);
}
