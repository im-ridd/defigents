import type { EyeTestChart } from '@defigents/api-contract';
import { describe, expect, it } from 'vitest';
import { AXIS, candlesFor, Geometry, latest, panned, zoomed } from './geometry.ts';

function chartOf(past: number, future = 0): EyeTestChart {
  const list = Array.from({ length: past + future }, (_, i) => i);
  const flat = (value: number): number[] => list.map(() => value);
  return {
    minutes: list.map((i) => (i - past) * 5),
    open: flat(100),
    high: flat(102),
    low: flat(98),
    close: flat(101),
    volume: flat(1),
    rsi: flat(50),
    average50: flat(100),
    average200: flat(100),
  };
}

const SIZE = { width: 400 + AXIS, height: 300 };

describe('the chart of the Eye test', () => {
  it('shows fewer candles on a phone', () => {
    expect(candlesFor(390)).toBe(68);
    expect(candlesFor(900)).toBe(120);
  });

  it('opens on the newest candles, and shows all that came after the decision', () => {
    expect(latest(chartOf(400), 100)).toEqual({ shown: 100, end: 406 });
    expect(latest(chartOf(400, 200), 100).shown).toBe(260);
    expect(latest(chartOf(30), 100).shown).toBe(40);
  });

  it('never scrolls out of the candles', () => {
    const view = latest(chartOf(400), 100);
    expect(panned(view, -10_000, 400).end).toBe(100);
    expect(panned(view, 10_000, 400).end).toBe(450);
  });

  it('zooms around the fingers', () => {
    const data = chartOf(400);
    const view = { shown: 100, end: 300 };
    const under = new Geometry(data, view, SIZE, []).indexAt(100);
    const closer = zoomed(view, 50, 0.25, 400);
    expect(closer.shown).toBe(50);
    expect(Math.abs(new Geometry(data, closer, SIZE, []).indexAt(100) - under)).toBeLessThanOrEqual(1);
    expect(zoomed(view, 1, 0.5, 400).shown).toBe(20);
    expect(zoomed(view, 9999, 0.5, 400).shown).toBe(410);
  });

  it('goes from price to height and back, and keeps the order in view', () => {
    const geometry = new Geometry(chartOf(400), latest(chartOf(400), 100), SIZE, [90, 101]);
    expect(geometry.low).toBeLessThan(90);
    expect(geometry.priceAt(geometry.y(99.5))).toBeCloseTo(99.5, 9);
    expect(geometry.priceAt(-50)).toBeCloseTo(geometry.high, 9);
    expect(geometry.priceSpan(geometry.priceHeight)).toBeCloseTo(geometry.high - geometry.low, 9);
  });
});
