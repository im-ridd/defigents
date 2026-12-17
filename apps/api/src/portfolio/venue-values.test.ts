import { decimal } from '@defigents/core';
import { describe, expect, it } from 'vitest';
import { addVenueValues, type VenueValueRow } from './venue-values.ts';

const HOUR = 3_600_000;
const ends = [1, 2, 3, 4, 5].map((h) => h * HOUR);
const row = (wallet: string, hours: number, value: string): VenueValueRow => ({
  managedWalletId: wallet,
  venue: 'venue:hyperliquid',
  at: new Date(hours * HOUR),
  value: decimal(value),
});

describe('venue accounts in a chart (Agents 3-10f)', () => {
  it('leaves a chart without readings as it is', () => {
    const points = [{ index: 2, totalUsd: decimal('10') }];
    expect(addVenueValues(points, ends, [])).toEqual(points);
  });

  it('adds each account at its latest reading, from its first one, and starts where either starts', () => {
    const points = [
      { index: 2, totalUsd: decimal('10') },
      { index: 3, totalUsd: decimal('11') },
      { index: 4, totalUsd: decimal('12') },
    ];
    const rows = [row('a', 0.5, '100.004'), row('a', 3, '90'), row('b', 4.5, '5.5')];
    expect(addVenueValues(points, ends, rows)).toEqual([
      { index: 0, totalUsd: '100' },
      { index: 1, totalUsd: '100' },
      { index: 2, totalUsd: '100' },
      { index: 3, totalUsd: '101' },
      { index: 4, totalUsd: '107.5' },
    ]);
  });
});
