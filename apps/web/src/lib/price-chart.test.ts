import { describe, expect, it } from 'vitest';
import { chartScale } from './price-chart.ts';

describe('the ticket chart scale (3-10c)', () => {
  it('widens the scale for lines near the prices and pins the far ones to an edge', () => {
    const scale = chartScale(
      [99_000, 100_500, 101_000],
      [
        { kind: 'entry', label: 'Entry', price: 100_000 },
        { kind: 'take-profit', label: 'TP', price: 101_800 },
        { kind: 'stop', label: 'SL', price: 98_500 },
        { kind: 'liquidation', label: 'Liq.', price: 68_376 },
      ],
    );
    expect(scale?.min).toBe(98_500);
    expect(scale?.max).toBe(101_800);
    expect(scale?.levels.map((l) => [l.kind, l.at])).toEqual([
      ['entry', 'inside'],
      ['take-profit', 'inside'],
      ['stop', 'inside'],
      ['liquidation', 'below'],
    ]);
  });

  it('pins a line far above, and has no scale without prices', () => {
    const scale = chartScale([10, 11], [{ kind: 'take-profit', label: 'TP', price: 20 }]);
    expect(scale?.max).toBe(11);
    expect(scale?.levels[0]?.at).toBe('above');
    expect(chartScale([], [])).toBeNull();
  });
});
