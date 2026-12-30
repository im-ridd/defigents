import { describe, expect, it } from 'vitest';
import { glideAt } from './glide.ts';

describe('the way back to its place', () => {
  it('starts where the finger left it and ends exactly in place', () => {
    expect(glideAt(-120, 0)).toBe(-120);
    expect(Math.abs(glideAt(-120, 240))).toBe(0);
    expect(Math.abs(glideAt(300, 5000))).toBe(0);
  });

  it('never goes back or past its place', () => {
    const steps = Array.from({ length: 25 }, (_, i) => glideAt(300, i * 10));
    for (const [i, at] of steps.entries()) {
      expect(at).toBeGreaterThanOrEqual(0);
      if (i > 0) expect(at).toBeLessThan(steps[i - 1] ?? 0);
    }
  });
});
