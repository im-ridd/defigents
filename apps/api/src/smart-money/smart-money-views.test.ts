import { describe, expect, it } from 'vitest';
import type { CandidateRow } from './smart-money-repository.ts';
import { analysisView, coinOf, curvesView } from './smart-money-views.ts';

describe('smart money views', () => {
  it('names the coin of a perp, HIP-3 markets included', () => {
    expect(coinOf('venue:hyperliquid/perp:BTC')).toBe('BTC');
    expect(coinOf('venue:hyperliquid/perp:xyz.TSLA')).toBe('xyz.TSLA');
  });

  it('gives every curve window, ignoring stored data of the wrong shape', () => {
    expect(curvesView({ week: [[1, '2', '3']] })).toEqual({ day: [], week: [[1, '2', '3']], month: [], allTime: [] });
    expect(curvesView({ week: [[1, 2, 3]] })).toEqual({ day: [], week: [], month: [], allTime: [] });
    expect(curvesView(null)).toEqual({ day: [], week: [], month: [], allTime: [] });
  });

  it('has no analysis until the candidate is analysed', () => {
    const row = { positiveFortnights: null, analyzedAt: null } as unknown as CandidateRow;
    expect(analysisView(row)).toBeNull();
  });
});
