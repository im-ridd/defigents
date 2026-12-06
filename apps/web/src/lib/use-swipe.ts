'use client';

import { useCallback, useLayoutEffect, useRef } from 'react';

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

function settle(element: HTMLElement, animate: boolean): void {
  element.style.transition = animate ? 'transform 200ms ease-out' : '';
  element.style.transform = '';
}

/**
 * A callback ref for the element that follows the finger. `onStep` changes the section and says
 * whether there was one to go to (none past the first or the last): if not, the content springs back.
 */
export function useSwipe(
  onStep: (step: SwipeStep) => boolean,
  /** How far the finger went, as a share of the width (negative: toward the next section); 0 at the end. */
  onDrag?: (share: number) => void,
): (element: HTMLElement | null) => (() => void) | undefined {
  const step = useRef(onStep);
  const drag = useRef(onDrag);
  // The latest handlers, read during a gesture (the listeners stay attached between renders).
  useLayoutEffect(() => {
    step.current = onStep;
    drag.current = onDrag;
  });
  return useCallback((element: HTMLElement | null) => {
    if (!element) return undefined;
    let gesture: Gesture | null = null;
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
      element.style.transition = 'none';
      element.style.transform = `translateX(${String(gesture.dx)}px)`;
      drag.current?.(gesture.dx / Math.max(element.clientWidth, 1));
    };
    const end = (event: TouchEvent): void => {
      const done = gesture;
      gesture = null;
      if (done?.axis !== 'x') return;
      const next = swipeStep(done.dx, element.clientWidth, event.timeStamp - done.at);
      const moved = next !== null && step.current(next);
      // A new section slides in on its own; otherwise the content springs back.
      settle(element, !moved);
      drag.current?.(0);
    };
    element.addEventListener('touchstart', start, { passive: true });
    element.addEventListener('touchmove', move, { passive: false });
    element.addEventListener('touchend', end);
    element.addEventListener('touchcancel', end);
    return () => {
      element.removeEventListener('touchstart', start);
      element.removeEventListener('touchmove', move);
      element.removeEventListener('touchend', end);
      element.removeEventListener('touchcancel', end);
    };
  }, []);
}
