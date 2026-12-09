import type { AirdropSummary } from '@defigents/api-contract';
import { describe, expect, it } from 'vitest';
import {
  daysUntil,
  formatDeadlineDay,
  groupByStatus,
  parseUsd,
  relativeDay,
  splitList,
  upcomingDeadlines,
} from './airdrops.ts';

const NOW = new Date('2026-12-09T23:30:00Z');

const project = (id: string, status: AirdropSummary['status'], date: string | null): AirdropSummary => ({
  id,
  name: id,
  ticker: null,
  category: 'perp_dex',
  status,
  chains: [],
  raisedUsd: null,
  cost: null,
  nextDeadline: date === null ? null : { what: 'Snapshot', date },
  tasks: 0,
  tasksDone: 0,
  tracking: null,
  updatedAt: NOW.toISOString(),
});

describe('airdrops', () => {
  it('counts days to a deadline in UTC days', () => {
    expect(daysUntil('2026-12-09', NOW)).toBe(0);
    expect(daysUntil('2026-12-20', NOW)).toBe(11);
    expect(relativeDay('2026-12-10', NOW)).toBe('tomorrow');
    expect(relativeDay('2026-12-06', NOW)).toBe('3 days ago');
    expect(formatDeadlineDay('2026-12-20')).toBe('Dec 20, 2026');
  });

  it('groups the cards by status, what needs doing now first', () => {
    const groups = groupByStatus([
      project('a', 'farming', null),
      project('b', 'claim', null),
      project('c', 'farming', null),
    ]);
    expect(groups.map(([status, list]) => [status, list.map((p) => p.id)])).toEqual([
      ['claim', ['b']],
      ['farming', ['a', 'c']],
    ]);
  });

  it('lists the deadlines of the next days, earliest first, without ended cards', () => {
    const list = upcomingDeadlines(
      [
        project('late', 'farming', '2027-03-01'),
        project('soon', 'snapshot', '2026-12-12'),
        project('over', 'ended', '2026-12-10'),
        project('next', 'farming', '2026-12-25'),
      ],
      NOW,
    );
    expect(list.map((u) => u.project.id)).toEqual(['soon', 'next']);
  });

  it('reads typed lists and dollar amounts', () => {
    expect(splitList(' Solana, Arbitrum,\nSolana ,, ')).toEqual(['Solana', 'Arbitrum']);
    expect(parseUsd('12.5M')).toBe('12500000');
    expect(parseUsd('$3,000,000')).toBe('3000000');
    expect(parseUsd('1.2345k')).toBe('1234.5');
    expect(parseUsd('750')).toBe('750');
    expect(parseUsd('lots')).toBeNull();
  });
});
