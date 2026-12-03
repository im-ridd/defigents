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

  it('switches past a quarter of the width (at most 80px): finger left is the next section', () => {
    expect(swipeStep(-90, 390)).toBe(1);
    expect(swipeStep(90, 390)).toBe(-1);
    expect(swipeStep(-60, 390)).toBeNull();
    expect(swipeStep(-60, 200)).toBe(1);
  });
});
