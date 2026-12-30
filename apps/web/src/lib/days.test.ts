import { describe, expect, it } from 'vitest';
import { dayName, groupByDay, momentName } from './days.ts';

const NOW = new Date(2026, 11, 30, 12, 0);
const at = (...parts: [number, number, number, number]): string => new Date(...parts).toISOString();

describe('days of a history', () => {
  it('names the near days, and gives the year only when it is another one', () => {
    expect(dayName(at(2026, 11, 30, 1), NOW)).toBe('Today');
    expect(dayName(at(2026, 11, 29, 23), NOW)).toBe('Yesterday');
    expect(dayName(at(2026, 11, 27, 9), NOW)).toBe('Dec 27');
    expect(dayName(at(2025, 11, 27, 9), NOW)).toBe('Dec 27, 2025');
    expect(momentName(at(2026, 11, 30, 9), NOW)).toBe('Today, 09:00 AM');
  });

  it('puts what happened under its day, in the order given', () => {
    const items = [at(2026, 11, 30, 11), at(2026, 11, 30, 8), at(2026, 11, 28, 8)].map((ts) => ({ ts }));
    expect(groupByDay(items, NOW).map((d) => [d.name, d.items.length])).toEqual([
      ['Today', 2],
      ['Dec 28', 1],
    ]);
  });
});
