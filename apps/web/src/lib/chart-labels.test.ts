import { describe, expect, it } from 'vitest';
import { barLevel, lineBetween, placeLabels, textWidth, type Drawn } from './chart-labels.ts';

/** A chart 100 to 200 dollars, one dollar a pixel, the highest at the top. */
const place = (drawn: Drawn[], min = 100, max = 200) =>
  placeLabels({
    min,
    max,
    y: (value) => 220 - value,
    write: (values) => values.map((v) => `$${String(v)}`),
    drawnUnder: () => drawn,
  });

describe('the values written over a chart', () => {
  it('go above their lines when nothing passes there', () => {
    const [top, middle, low] = place([]);
    expect(top).toMatchObject({ text: '$200', clear: true });
    expect(top?.textY).toBeLessThan(top?.y ?? 0);
    expect(middle).toMatchObject({ text: '$150', clear: true });
    expect(low?.textY).toBeLessThan(low?.y ?? 0);
  });

  it('keep clear of a line that ends at the highest or at the lowest value', () => {
    expect(place([{ top: 20, bottom: 30 }])[0]?.clear).toBe(true);
    const low = place([{ top: 110, bottom: 120 }])[2];
    expect(low?.clear).toBe(true);
    expect(low?.textY).toBeGreaterThan(low?.y ?? 0);
  });

  it('move below the middle line when the chart passes just above it', () => {
    const middle = place([{ top: 55, bottom: 66 }])[1];
    expect(middle).toMatchObject({ value: 150, clear: true });
    expect(middle?.textY).toBeGreaterThan(middle?.y ?? 0);
  });

  it('take another height near the middle when both sides are drawn over', () => {
    const drawn = { top: 60, bottom: 80 };
    const middle = place([drawn])[1];
    expect(middle?.value).not.toBe(150);
    expect(middle?.clear).toBe(true);
    const text = { top: (middle?.textY ?? 0) - 10, bottom: middle?.textY ?? 0 };
    expect(text.bottom < drawn.top || text.top > drawn.bottom).toBe(true);
  });

  it('say when no place is free', () => {
    expect(place([{ top: 0, bottom: 240 }]).every((label) => !label.clear)).toBe(true);
  });

  it('write a flat chart once', () => {
    expect(place([], 120, 120).map((label) => label.text)).toEqual(['$120']);
  });
});

describe('the part of a line behind the values', () => {
  const line = [
    { x: 0, y: 0 },
    { x: 100, y: 100 },
    { x: 200, y: 50 },
  ];

  it('covers what the line crosses, also between two far points', () => {
    expect(lineBetween(line, 20, 40)).toEqual([{ top: 20, bottom: 40 }]);
    expect(lineBetween(line, 80, 120)).toEqual([{ top: 80, bottom: 100 }]);
  });

  it('is nothing where the line does not pass', () => {
    expect(lineBetween(line, 210, 240)).toEqual([]);
  });
});

describe('the second level of a bar chart', () => {
  it('is half of the highest bar, or higher when the last bars are taller', () => {
    expect(barLevel([])).toBeCloseTo(0.5);
    expect(barLevel([0.2, 0.5])).toBeCloseTo(0.5);
    expect(barLevel([0.2, 0.64])).toBeCloseTo(0.7);
  });

  it('is left out behind the highest bars', () => {
    expect(barLevel([1])).toBeUndefined();
  });
});

it('a longer value is wider', () => {
  expect(textWidth('$0.00001234')).toBeGreaterThan(textWidth('$97.1K'));
});
