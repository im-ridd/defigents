import type { AirdropAlertsResponse, AirdropSummary } from '@defigents/api-contract';
import { describe, expect, it } from 'vitest';
import {
  lastFarmedAt,
  parsePoints,
  pointsAreRead,
  pointsToNote,
  stalePoints,
  waitingAirdrops,
  weekChange,
} from './farming.ts';

const NOW = new Date('2026-12-10T15:00:00Z');
const farmed = {
  tracking: 'farming' as const,
  points: '1500',
  pointsDay: '2026-12-10',
  pointsWeekAgo: '1000',
  pointsSource: null,
  pointsRead: false,
  lastFarmedDay: '2026-12-08',
  lastActivityAt: null,
};
const plain = (value: string): string => value;

describe('farming', () => {
  it('takes the later of the activity read and the day farmed', () => {
    expect(lastFarmedAt(farmed)).toBe('2026-12-08T00:00:00Z');
    expect(lastFarmedAt({ ...farmed, lastActivityAt: '2026-12-09T10:00:00Z' })).toBe('2026-12-09T10:00:00Z');
    expect(lastFarmedAt({ ...farmed, lastActivityAt: '2026-12-01T10:00:00Z' })).toBe('2026-12-08T00:00:00Z');
    expect(lastFarmedAt({ ...farmed, lastFarmedDay: null })).toBeNull();
  });

  it('writes what the points did in a week, only with both readings', () => {
    expect(weekChange(farmed, plain)).toBe('+500');
    expect(weekChange({ ...farmed, points: '800' }, plain)).toBe('−200');
    expect(weekChange({ ...farmed, points: '1000' }, plain)).toBeNull();
    expect(weekChange({ ...farmed, pointsWeekAgo: null }, plain)).toBeNull();
  });

  it('asks to note the points again after a week, only for a card farmed', () => {
    expect(stalePoints(farmed, NOW)).toBeNull();
    expect(stalePoints({ ...farmed, pointsDay: '2026-12-03' }, NOW)).toBeNull();
    expect(stalePoints({ ...farmed, pointsDay: '2026-12-01' }, NOW)).toBe(9);
    expect(stalePoints({ ...farmed, pointsDay: '2026-12-01', tracking: 'watching' }, NOW)).toBeNull();
    expect(stalePoints({ ...farmed, pointsDay: null }, NOW)).toBeNull();
  });

  it('lists the cards whose points wait, those forgotten for longer first', () => {
    const card = (id: string, pointsDay: string) => ({ ...farmed, id, pointsDay }) as unknown as AirdropSummary;
    const cards = [card('a', '2026-12-01'), card('b', '2026-12-09'), card('c', '2026-11-20')];
    expect(pointsToNote(cards, NOW).map(({ project, days }) => [project.id, days])).toEqual([
      ['c', 20],
      ['a', 9],
    ]);
  });

  it('does not ask to note points read from the program (A10)', () => {
    const read = { ...farmed, pointsDay: '2026-12-01', pointsSource: 'imperial' as const, pointsRead: true };
    expect(pointsAreRead(read)).toBe(true);
    expect(stalePoints(read, NOW)).toBeNull();
    // No wallet with points there yet: they are still typed.
    expect(pointsAreRead({ ...read, pointsRead: false })).toBe(false);
    expect(stalePoints({ ...read, pointsRead: false }, NOW)).toBe(9);
  });

  it('reads points as typed, thousands separators included', () => {
    expect(parsePoints(' 1,200.5 ')).toBe('1200.5');
    expect(parsePoints('-3')).toBeNull();
    expect(parsePoints('abc')).toBeNull();
    expect(parsePoints('')).toBeNull();
  });

  it('counts what waits in the airdrops and names the nearest deadline', () => {
    const alert = (name: string, date: string | null): AirdropAlertsResponse['alerts'][number] => ({
      key: name,
      projectId: name,
      name,
      kind: date === null ? 'claim' : 'deadline',
      deadline: date === null ? null : { what: 'Season ends', date },
    });
    const cards = [{ ...farmed, pointsDay: '2026-12-01' }, farmed] as unknown as AirdropSummary[];
    const alerts = {
      alerts: [alert('Open', null), alert('Late', '2026-12-16'), alert('Soon', '2026-12-14')],
      rewards: [{}, {}],
    } as unknown as AirdropAlertsResponse;
    expect(waitingAirdrops(cards, alerts, NOW)).toEqual({
      count: 5,
      nearest: { name: 'Soon', what: 'Season ends', date: '2026-12-14' },
    });
    expect(waitingAirdrops(cards, undefined, NOW)).toEqual({ count: 1, nearest: null });
    expect(waitingAirdrops([], undefined, NOW)).toEqual({ count: 0, nearest: null });
  });
});
