import { describe, expect, it } from 'vitest';
import type { MetricRow } from './market-repository.ts';
import { fedView, relativeChange, Snapshot } from './market-views.ts';
import { decimal } from '@defigents/core';

const row = (subject: string, value: string): MetricRow => ({
  venue: 'polymarket',
  metric: 'fed-decision',
  subject,
  value,
  ts: new Date('2026-12-06T10:00:00Z'),
  updatedAt: new Date('2026-12-06T10:05:00Z'),
});

describe('market views', () => {
  it('shows the next Fed meeting, not one already past, the most likely outcome first', () => {
    const now = new Snapshot([
      row('2026-11-01|No change', '1'),
      row('2026-12-09|No change', '0.2'),
      row('2026-12-09|25 bps increase', '0.8'),
      row('2027-01-27|No change', '0.6'),
    ]);
    expect(fedView(now, '2026-12-06')).toEqual({
      meeting: '2026-12-09',
      outcomes: [
        { outcome: '25 bps increase', probability: '0.8' },
        { outcome: 'No change', probability: '0.2' },
      ],
    });
    // After the last meeting with odds, that one stays until new odds arrive.
    expect(fedView(now, '2027-02-01')?.meeting).toBe('2027-01-27');
    expect(fedView(new Snapshot([]), '2026-12-06')).toBeNull();
  });

  it('computes a change only with both values and from a non-zero one', () => {
    expect(relativeChange(decimal('110'), decimal('100'))).toBe('0.1');
    expect(relativeChange(decimal('110'), null)).toBeNull();
    expect(relativeChange(decimal('110'), decimal('0'))).toBeNull();
  });
});
