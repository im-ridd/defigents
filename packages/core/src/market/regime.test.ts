import { describe, expect, it } from 'vitest';
import { decimal } from '../decimal.ts';
import { marketRegime, regimeAt, regimeSeries, regimeValue } from './regime.ts';

/** `days` closes going from `from` to `to` in a straight line. */
function line(from: number, to: number, days: number): string[] {
  return Array.from({ length: days }, (_, i) => String(from + ((to - from) * i) / (days - 1)));
}

describe('market regime', () => {
  it('calls a steady rise bull, a steady fall bear', () => {
    const up = marketRegime(line(100, 299, 200).map((c) => decimal(c)));
    expect(up).toMatchObject({ regime: 'bull', close: '299', sma200: '199.5', sma50: '274.5' });
    // 30 days before the last close: 269 → 299 / 269 − 1.
    expect(up?.return30d).toBe('0.11152416');
    expect(marketRegime(line(299, 100, 200).map((c) => decimal(c)))?.regime).toBe('bear');
  });

  it('calls range a fall that is still above the long average', () => {
    const closes = [...line(100, 300, 150), ...line(300, 210, 50)].map((c) => decimal(c));
    expect(marketRegime(closes)?.regime).toBe('range');
  });

  it('needs 200 days, and stores the regime as a number', () => {
    expect(marketRegime(line(1, 2, 199).map((c) => decimal(c)))).toBeUndefined();
    expect([regimeValue('bull'), regimeValue('range'), regimeValue('bear')]).toEqual(['1', '0', '-1']);
  });

  it('gives over a history the same reading as marketRegime on each day, known at its close', () => {
    const closes = [...line(100, 300, 220), ...line(300, 120, 90), ...line(120, 180, 40)].map((c) => decimal(c));
    const DAY = 86_400_000;
    const start = Date.UTC(2024, 0, 1);
    const points = regimeSeries(closes.map((close, i) => ({ start: new Date(start + i * DAY), close })));
    expect(points).toHaveLength(closes.length - 199);
    points.forEach((point, k) => {
      const i = k + 199;
      expect(point.at.getTime()).toBe(start + (i + 1) * DAY);
      expect(point.reading).toEqual(marketRegime(closes.slice(0, i + 1)));
    });
    expect(new Set(points.map((p) => p.reading.regime))).toEqual(new Set(['bull', 'range', 'bear']));
  });

  it('looks up the regime known at a moment: none before the first close that made one', () => {
    const closes = line(100, 299, 205).map((c) => decimal(c));
    const DAY = 86_400_000;
    const points = regimeSeries(closes.map((close, i) => ({ start: new Date(i * DAY), close })));
    expect(regimeAt(points, 200 * DAY - 1)).toBeNull();
    expect(regimeAt(points, 200 * DAY)).toBe('bull');
    expect(regimeAt(points, 10_000 * DAY)).toBe('bull');
    expect(regimeAt([], 0)).toBeNull();
  });
});
