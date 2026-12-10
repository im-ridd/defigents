import { describe, expect, it } from 'vitest';
import { byUrgency, countDone, factsView, isTaskDone, keptIds, mergeTasksDone, nextDeadline } from './airdrop-views.ts';

const NOW = new Date('2026-12-09T15:00:00Z');
const at = (iso: string): Date => new Date(iso);

describe('airdrop views', () => {
  it('counts a one-off task done for ever, a daily one for its UTC day, a weekly one for seven days', () => {
    expect(isTaskDone('once', undefined, NOW)).toBe(false);
    expect(isTaskDone('once', at('2026-01-01T00:00:00Z'), NOW)).toBe(true);
    expect(isTaskDone('daily', at('2026-12-09T00:10:00Z'), NOW)).toBe(true);
    expect(isTaskDone('daily', at('2026-12-08T23:59:00Z'), NOW)).toBe(false);
    expect(isTaskDone('weekly', at('2026-12-03T16:00:00Z'), NOW)).toBe(true);
    expect(isTaskDone('weekly', at('2026-12-02T14:00:00Z'), NOW)).toBe(false);
  });

  it('finds the first deadline from today on', () => {
    const deadlines = [
      { what: 'TGE', date: '2027-01-15' },
      { what: 'Season 1 ends', date: '2026-12-09' },
      { what: 'Snapshot', date: '2026-11-30' },
    ];
    expect(nextDeadline(deadlines, NOW)).toEqual({ what: 'Season 1 ends', date: '2026-12-09' });
    expect(nextDeadline([{ what: 'Snapshot', date: '2026-11-30' }], NOW)).toBeNull();
  });

  it('keeps when a task still counting as done was done, dates the newly checked ones now, drops the rest', () => {
    const tasks = [
      { id: 'a', repeat: 'once' as const },
      { id: 'b', repeat: 'daily' as const },
      { id: 'c', repeat: 'daily' as const },
      { id: 'd', repeat: 'weekly' as const },
    ];
    const previous = {
      a: '2026-10-01T00:00:00.000Z',
      b: '2026-12-08T10:00:00.000Z',
      c: '2026-12-09T09:00:00.000Z',
      d: '2026-12-05T09:00:00.000Z',
      gone: '2026-12-09T09:00:00.000Z',
    };
    const merged = mergeTasksDone(tasks, previous, ['a', 'b', 'c', 'gone'], NOW);
    expect(merged).toEqual({ a: previous.a, b: NOW.toISOString(), c: previous.c });
    expect(countDone(tasks, previous, NOW)).toBe(3);
  });

  it('puts upcoming deadlines first, earliest first, then the most recently updated', () => {
    const card = (name: string, date: string | null, updated: string) => ({
      name,
      nextDeadline: date === null ? null : { what: 'x', date },
      updatedAt: at(updated),
    });
    const cards = [
      card('old', null, '2026-11-01T00:00:00Z'),
      card('late', '2027-02-01', '2026-11-01T00:00:00Z'),
      card('new', null, '2026-12-01T00:00:00Z'),
      card('soon', '2026-12-20', '2026-10-01T00:00:00Z'),
    ];
    expect(cards.toSorted(byUrgency).map((c) => c.name)).toEqual(['soon', 'late', 'new', 'old']);
  });

  it('keeps only known ids, once each', () => {
    expect(keptIds(['b', 'x', 'a', 'b'], new Set(['a', 'b']))).toEqual(['b', 'a']);
  });
});

describe('facts view', () => {
  const row = {
    projectId: 'p',
    defillamaSlug: 'pacifica',
    defillamaName: null,
    matchedBy: 'name',
    tvlUsd: '20000000',
    tvlChange30d: null,
    firstTvlAt: at('2026-09-01T00:00:00Z'),
    raises: [],
    hacks: [{ at: '2026-10-01T00:00:00.000Z', lostUsd: '862000', returnedUsd: '862000', classification: 'Oracle' }],
    coingeckoId: null,
    tokenSymbol: null,
    tokenPriceUsd: null,
    marketCapUsd: null,
    checkedAt: NOW,
  };

  it('says how the project was matched, since when it is around, and that it has no token yet', () => {
    expect(factsView(row)).toEqual({
      defillama: {
        slug: 'pacifica',
        name: 'pacifica',
        url: 'https://defillama.com/protocol/pacifica',
        matchedBy: 'name',
      },
      tvlUsd: '20000000',
      tvlChange30d: null,
      since: '2026-09-01T00:00:00.000Z',
      raises: [],
      hacks: [{ date: '2026-10-01T00:00:00.000Z', lostUsd: '862000', returnedUsd: '862000', classification: 'Oracle' }],
      token: null,
      checkedAt: NOW.toISOString(),
    });
  });

  it('shows only the token when DefiLlama does not know the project', () => {
    const view = factsView({ ...row, defillamaSlug: null, firstTvlAt: null, coingeckoId: 'example' });
    expect(view.defillama).toBeNull();
    expect(view.since).toBeNull();
    expect(view.token?.url).toBe('https://www.coingecko.com/en/coins/example');
  });
});
