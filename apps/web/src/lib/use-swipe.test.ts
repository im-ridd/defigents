import { describe, expect, it } from 'vitest';
import { swipeAxis, swipeStep } from './use-swipe.ts';

describe('swipe', () => {
  it('waits for a clear direction before taking the gesture', () => {
    expect(swipeAxis(5, 4)).toBeNull();
    expect(swipeAxis(30, 5)).toBe('x');
    expect(swipeAxis(-30, 10)).toBe('x');
    // Diagonal or vertical: the page scrolls.
    expect(swipeAxis(20, 19)).toBe('y');
    expect(swipeAxis(2, 40)).toBe('y');
  });

  it('switches past a sixth of the width (at most 60px): finger left is the next section', () => {
    expect(swipeStep(-60, 390)).toBe(1);
    expect(swipeStep(60, 390)).toBe(-1);
    expect(swipeStep(-45, 390)).toBeNull();
    expect(swipeStep(-40, 200)).toBe(1);
  });

  it('switches on a quick flick, even a short one', () => {
    expect(swipeStep(-40, 390, 80)).toBe(1);
    expect(swipeStep(30, 390, 60)).toBe(-1);
    // Slow and short, or too short whatever the speed: nothing.
    expect(swipeStep(-40, 390, 400)).toBeNull();
    expect(swipeStep(-15, 390, 10)).toBeNull();
  });
});
