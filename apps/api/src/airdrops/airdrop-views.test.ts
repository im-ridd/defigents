import { describe, expect, it } from 'vitest';
import { decimal } from '@defigents/core';
import {
  activityView,
  byUrgency,
  costView,
  countDone,
  factsView,
  isTaskDone,
  keptIds,
  mergeTasksDone,
  nextDeadline,
  tradingView,
} from './airdrop-views.ts';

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

describe('activityView (A4)', () => {
  const ETH = 'eip155:1/slip44:60';
  const row = (ts: string, fee: string, walletId = 'w1', feeAssetId = ETH) => ({
    walletId,
    ts: new Date(ts),
    fee,
    feeAssetId,
  });
  const prices = {
    decimals: new Map([[ETH, 18]]),
    priceAt: (assetId: string, at: Date) => {
      if (assetId !== ETH) return undefined;
      return decimal(at.getTime() < Date.parse('2026-11-10') ? '3000' : '2000');
    },
  };

  it('counts the transactions and values each fee at the price of its day, with what was spent', () => {
    const view = activityView(
      [
        row('2026-11-01T00:00:00Z', '1000000000000000'),
        row('2026-11-20T00:00:00Z', '1500000000000000', 'w2'),
        row('2026-11-21T00:00:00Z', '5', 'w2', 'unknown:asset'),
      ],
      prices,
      '10.5',
    );
    expect(view).toEqual({
      transactions: 3,
      wallets: 2,
      firstAt: '2026-11-01T00:00:00.000Z',
      lastAt: '2026-11-21T00:00:00.000Z',
      feesUsd: '6',
      unpricedFees: 1,
      costUsd: '16.5',
    });
  });

  it('is empty, with the spending alone, when no wallet used the contracts', () => {
    expect(activityView([], prices, null)).toEqual({
      transactions: 0,
      wallets: 0,
      firstAt: null,
      lastAt: null,
      feesUsd: '0',
      unpricedFees: 0,
      costUsd: '0',
    });
  });
});

describe('venue views', () => {
  const totals = {
    fills: 3,
    volumeUsd: '1500.125',
    volume7dUsd: '0',
    feesUsd: '0.6',
    realizedPnlUsd: '-0.6',
    firstAt: at('2026-01-01T00:00:00Z'),
    lastAt: at('2026-02-01T00:00:00Z'),
  };
  const account = (found: boolean, complete: boolean, checkedAt: string) => ({
    found,
    equityUsd: found ? '10.005' : null,
    pnlUsd: found ? '-1' : null,
    complete,
    checkedAt: at(checkedAt),
  });

  it('adds up the accounts found, and is complete once each was read to its first fill', () => {
    const view = tradingView('pacifica', {
      totals,
      accounts: [
        account(true, true, '2026-12-09T10:00:00Z'),
        account(true, true, '2026-12-09T09:00:00Z'),
        account(false, false, '2026-12-09T11:00:00Z'),
      ],
    });
    expect(view).toMatchObject({ accounts: 2, volumeUsd: '1500.13', equityUsd: '20.01', pnlUsd: '-2', complete: true });
    expect(view.checkedAt).toBe('2026-12-09T09:00:00.000Z');
  });

  it('has no equity nor completeness before the first reading', () => {
    const view = tradingView('pacifica', { totals: { ...totals, fills: 0 }, accounts: [] });
    expect(view).toMatchObject({ accounts: 0, equityUsd: null, pnlUsd: null, complete: false, checkedAt: null });
  });

  it('divides everything spent by the points', () => {
    expect(costView(['0.6', null, '25.5'], '1000')).toEqual({
      totalUsd: '26.1',
      points: '1000',
      perPointUsd: '0.0261',
    });
    expect(costView([null, null, null], null)).toEqual({ totalUsd: '0', points: null, perPointUsd: null });
    expect(costView(['3'], '0')).toEqual({ totalUsd: '3', points: '0', perPointUsd: null });
  });
});
