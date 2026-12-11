import type { AirdropSummary } from '@defigents/api-contract';
import { describe, expect, it } from 'vitest';
import {
  ageLabel,
  alertsWorthShowing,
  daysUntil,
  formatDeadlineDay,
  groupByStatus,
  idleDays,
  parseUsd,
  raisedTotal,
  relativeDay,
  sectionsOf,
  splitList,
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
  tagline: null,
  priority: null,
  published: true,
  logoVersion: null,
  nextDeadline: date === null ? null : { what: 'Snapshot', date },
  tasks: 0,
  tasksDone: 0,
  tracking: null,
  lastActivityAt: null,
  points: null,
  pointsDay: null,
  pointsWeekAgo: null,
  pointsSource: null,
  pointsRead: false,
  lastFarmedDay: null,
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

  it('splits the cards: mine, the opportunities by status, then the ended and skipped', () => {
    const tracked = (id: string, status: AirdropSummary['status'], tracking: AirdropSummary['tracking']) => ({
      ...project(id, status, null),
      tracking,
    });
    const sections = sectionsOf([
      tracked('mine', 'farming', 'farming'),
      tracked('done', 'claim', 'done'),
      tracked('no', 'farming', 'skipped'),
      project('open', 'farming', null),
      project('claim', 'claim', null),
      project('over', 'ended', null),
    ]);
    expect(sections.mine.map((p) => p.id)).toEqual(['mine', 'done']);
    expect(sections.opportunities.map(([status, list]) => [status, list.map((p) => p.id)])).toEqual([
      ['claim', ['claim']],
      ['farming', ['open']],
    ]);
    expect(sections.past.map((p) => p.id)).toEqual(['no', 'over']);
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

describe('project facts', () => {
  it('adds up the rounds that say how much', () => {
    expect(raisedTotal([{ amountUsd: '50000000' }, { amountUsd: null }, { amountUsd: '1500000' }])).toBe('51500000');
    expect(raisedTotal([{ amountUsd: null }])).toBeNull();
  });

  it('says how long a project is around', () => {
    expect(ageLabel('2026-12-01T00:00:00Z', NOW)).toBe('1 week');
    expect(ageLabel('2026-12-09T00:00:00Z', NOW)).toBe('under a week');
    expect(ageLabel('2026-07-01T00:00:00Z', NOW)).toBe('5 months');
    expect(ageLabel('2025-12-01T00:00:00Z', NOW)).toBe('1 year');
    expect(ageLabel('2024-09-01T00:00:00Z', NOW)).toBe('2 years 3 months');
  });
});

describe('activity reminder (A4)', () => {
  it('reminds of a project being farmed and not used for a week or more', () => {
    expect(idleDays('farming', '2026-12-01T10:00:00Z', NOW)).toBe(8);
    expect(idleDays('farming', '2026-12-03T10:00:00Z', NOW)).toBeNull();
    expect(idleDays('watching', '2026-11-01T10:00:00Z', NOW)).toBeNull();
    expect(idleDays('farming', null, NOW)).toBeNull();
  });
});

describe('alertsWorthShowing', () => {
  const alert = { key: 'claim:x', kind: 'claim' as const, projectId: 'x', name: 'X', deadline: null };

  it('shows an alert, or rewards worth a dollar together', () => {
    expect(alertsWorthShowing({ alerts: [alert], rewards: [], rewardsValueUsd: '0' })).toBe(true);
    expect(alertsWorthShowing({ alerts: [], rewards: [], rewardsValueUsd: '1' })).toBe(true);
    expect(alertsWorthShowing({ alerts: [], rewards: [], rewardsValueUsd: '0.97' })).toBe(false);
  });
});
