import { describe, expect, it } from 'vitest';
import { chartScale, withLiveClose } from './price-chart.ts';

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

describe('the live end of the ticket chart (3-10i)', () => {
  const candles = [
    { ts: '2026-12-17T10:00:00.000Z', open: '100', high: '105', low: '98', close: '101' },
    { ts: '2026-12-17T10:15:00.000Z', open: '101', high: '103', low: '99', close: '102' },
  ];

  it('closes the last candle at the mark, widening its high or low to it', () => {
    expect(withLiveClose(candles, '104').at(-1)).toMatchObject({ high: '104', low: '99', close: '104' });
    expect(withLiveClose(candles, '97.5').at(-1)).toMatchObject({ high: '103', low: '97.5', close: '97.5' });
    expect(withLiveClose(candles, '100').at(-1)).toMatchObject({ high: '103', low: '99', close: '100' });
    expect(withLiveClose(candles, '104')[0]).toBe(candles[0]);
  });

  it('keeps the candles as they are without a mark or without candles', () => {
    expect(withLiveClose(candles, null)).toBe(candles);
    expect(withLiveClose(candles, '0')).toBe(candles);
    expect(withLiveClose([], '100')).toHaveLength(0);
  });
});
