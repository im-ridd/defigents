import { describe, expect, it } from 'vitest';
import { farmingView, farmLog, taskLogChanges, weekOf } from './airdrop-farming.ts';
import { mergeTasksDone } from './airdrop-views.ts';

const NOW = new Date('2026-12-10T15:00:00Z');
const TASKS = [
  { id: 'a', title: 'Sign up', repeat: 'once' as const },
  { id: 'b', title: 'Daily check-in', repeat: 'daily' as const },
  { id: 'c', title: 'Weekly trade', repeat: 'weekly' as const },
];

describe('airdrop farming', () => {
  it('logs a task checked now and drops the day of a task unchecked', () => {
    const previous = { a: '2026-12-01T10:00:00Z', c: '2026-12-08T10:00:00Z' };
    const next = mergeTasksDone(TASKS, previous, ['a', 'b'], NOW);
    expect(taskLogChanges(TASKS, previous, next, NOW)).toEqual({
      added: [{ taskId: 'b', title: 'Daily check-in' }],
      removed: [{ taskId: 'c', day: '2026-12-08' }],
    });
  });

  it('logs a repeating task again once it is due, and leaves alone one that simply expired', () => {
    const previous = { b: '2026-12-09T09:00:00Z', c: '2026-12-01T09:00:00Z' };
    const again = mergeTasksDone(TASKS, previous, ['b'], NOW);
    expect(taskLogChanges(TASKS, previous, again, NOW)).toEqual({
      added: [{ taskId: 'b', title: 'Daily check-in' }],
      removed: [],
    });
    const kept = mergeTasksDone(TASKS, previous, [], NOW);
    expect(taskLogChanges(TASKS, previous, kept, NOW)).toEqual({ added: [], removed: [] });
  });

  it('changes nothing when the tasks done stay the same', () => {
    const previous = { a: '2026-12-01T10:00:00Z', b: '2026-12-10T08:00:00Z' };
    const next = mergeTasksDone(TASKS, previous, ['a', 'b'], NOW);
    expect(taskLogChanges(TASKS, previous, next, NOW)).toEqual({ added: [], removed: [] });
  });

  it('counts the days and the ISO weeks farmed', () => {
    expect(weekOf('2026-12-10')).toBe('2026-12-07');
    expect(weekOf('2026-12-07')).toBe('2026-12-07');
    expect(weekOf('2026-12-06')).toBe('2026-11-30');
    expect(farmingView(['2026-12-10', '2026-12-07', '2026-12-06', '2026-12-10'])).toEqual({
      days: 3,
      weeks: 2,
      firstDay: '2026-12-06',
    });
    expect(farmingView([])).toEqual({ days: 0, weeks: 0, firstDay: null });
  });

  it('merges the tasks and the points of each day, newest first', () => {
    const log = farmLog(
      [
        { taskId: 'b', day: '2026-12-09', title: 'Daily check-in' },
        { taskId: 'a', day: '2026-12-09', title: 'Sign up' },
        { taskId: 'b', day: '2026-12-10', title: 'Daily check-in' },
      ],
      [
        { day: '2026-12-08', points: '100' },
        { day: '2026-12-10', points: '150' },
      ],
      2,
    );
    expect(log).toEqual([
      { day: '2026-12-10', tasks: ['Daily check-in'], points: '150' },
      { day: '2026-12-09', tasks: ['Daily check-in', 'Sign up'], points: null },
    ]);
  });

  it('shows the points read (A10) only on the days farmed', () => {
    const log = farmLog(
      [{ taskId: 'b', day: '2026-12-09', title: 'Daily check-in' }],
      [
        { day: '2026-12-08', points: '100', read: true },
        { day: '2026-12-09', points: '120', read: true },
        { day: '2026-12-10', points: '150', read: false },
      ],
      10,
    );
    expect(log).toEqual([
      { day: '2026-12-10', tasks: [], points: '150' },
      { day: '2026-12-09', tasks: ['Daily check-in'], points: '120' },
    ]);
  });
});
