import type { AirdropCandidateSummary } from '@defigents/api-contract';
import { describe, expect, it } from 'vitest';
import { namedLongAgo, OLD_DAYS, radarSections, RECENT_DAYS, waitingCount } from './radar.ts';

const NOW = new Date('2026-12-10T12:00:00Z');
const daysAgo = (days: number): string => new Date(NOW.getTime() - days * 86_400_000).toISOString();

const candidate = (
  id: string,
  state: AirdropCandidateSummary['state'],
  lastDays: number,
  firstDays = lastDays,
  newPosts = 0,
): AirdropCandidateSummary => ({
  id,
  name: id,
  state,
  stateAt: daysAgo(lastDays),
  note: '',
  projectId: null,
  posts: 1,
  newPosts,
  firstPostedAt: daysAgo(firstDays),
  lastPostedAt: daysAgo(lastDays),
  kind: null,
  summary: null,
  status: null,
  category: null,
  why: null,
  pasted: false,
  similarTo: null,
});

const ids = (list: readonly AirdropCandidateSummary[]): string[] => list.map((c) => c.id);

describe('radar', () => {
  it('keeps the new ones of the last weeks, those first named recently first, and puts the rest away', () => {
    const sections = radarSections(
      [
        candidate('quiet', 'new', RECENT_DAYS + 1),
        candidate('veteran', 'new', 1, OLD_DAYS + 10),
        candidate('fresh-old-post', 'new', 5),
        candidate('fresh', 'new', 2),
        candidate('ignored', 'ignored', 1),
        candidate('done', 'card', 3),
        candidate('next', 'analyze', 200),
      ],
      NOW,
    );
    expect(ids(sections.analyze)).toEqual(['next']);
    expect(ids(sections.fresh)).toEqual(['fresh', 'fresh-old-post', 'veteran']);
    expect(ids(sections.rest)).toEqual(['ignored', 'done', 'quiet']);
  });

  it('puts the watched ones with posts since the decision first, and counts what waits', () => {
    const list = [
      candidate('calm', 'watch', 1),
      candidate('moving', 'watch', 10, 10, 2),
      candidate('fresh', 'new', 2),
      candidate('quiet', 'new', RECENT_DAYS + 1),
    ];
    expect(ids(radarSections(list, NOW).watch)).toEqual(['moving', 'calm']);
    expect(waitingCount(list, NOW)).toBe(2);
  });

  it('tells a project first named months ago', () => {
    expect(namedLongAgo(candidate('a', 'new', 1, OLD_DAYS + 1), NOW)).toBe(true);
    expect(namedLongAgo(candidate('b', 'new', 1, OLD_DAYS - 1), NOW)).toBe(false);
  });
});
