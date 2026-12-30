import { describe, expect, it } from 'vitest';
import { pnlScale, signedPercent, tone } from './pnl.ts';

describe('profit and loss', () => {
  it('puts zero in the middle with gains and losses, at an edge with only one of them', () => {
    expect(pnlScale([100, -200])).toEqual({ zero: 50, perUnit: 0.25 });
    expect(pnlScale([100, 50])).toEqual({ zero: 0, perUnit: 1 });
    expect(pnlScale([-100, 0])).toEqual({ zero: 100, perUnit: 1 });
  });

  it('never divides by nothing', () => {
    expect(Number.isFinite(pnlScale([]).perUnit)).toBe(true);
    expect(Number.isFinite(pnlScale([0, 0]).perUnit)).toBe(true);
  });

  it('writes a sign and a colour only when there is a change', () => {
    expect(signedPercent(0.001)).toBe('0%');
    expect(signedPercent(-3.14, 1)).toBe('−3.1%');
    expect([tone(1), tone(-1), tone(0), tone(null)]).toEqual(['text-gain', 'text-loss', 'text-sub', 'text-sub']);
  });
});
