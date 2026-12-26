import type { FlattenView, VenuePositionView } from '@defigents/api-contract';
import { describe, expect, it } from 'vitest';
import {
  alertPercent,
  DEFAULT_GUARD,
  flattenNotice,
  guardDraft,
  guardOf,
  guardSummary,
  percentOf,
} from './emergency.ts';

const flatten: FlattenView = {
  id: '00000000-0000-4000-8000-000000000001',
  scope: 'wallet',
  status: 'open',
  positions: 2,
  closes: 2,
  reason: null,
  requestedAt: '2026-12-16T10:00:00.000Z',
  finishedAt: null,
};

describe('liquidation guard', () => {
  it('reads its thresholds as percents', () => {
    expect(percentOf(1000)).toBe('10%');
    expect(percentOf(250)).toBe('2.5%');
    expect(guardSummary(DEFAULT_GUARD)).toBe(
      'Alert at 10% from the liquidation price, then close 25% of the position at 5%, at most every 2 minutes. ' +
        'With high leverage it waits for half of the starting distance to be gone, then three quarters.',
    );
    expect(guardSummary({ ...DEFAULT_GUARD, enabled: false })).toContain('Off');
    expect(guardSummary(DEFAULT_GUARD, true)).toContain('then close the whole position at 5%');
  });

  it('shows a position as near where the engine would alert', () => {
    const position = (entryPrice: string | null, liquidationPrice: string | null): VenuePositionView => ({
      market: 'hyperliquid:mainnet/perp:BTC',
      side: 'long',
      size: '0.01',
      entryPrice,
      value: '1000',
      unrealizedPnl: '0',
      liquidationPrice,
      leverage: '10',
    });
    expect(alertPercent(DEFAULT_GUARD, position('100000', '70000'))).toBe(10);
    expect(alertPercent(undefined, position('100000', '91000'))).toBeCloseTo(4.5);
    expect(alertPercent({ ...DEFAULT_GUARD, alertBps: 300 }, position('100000', '91000'))).toBe(3);
    expect(alertPercent(DEFAULT_GUARD, position(null, '91000'))).toBe(10);
  });

  it('turns the typed percents into what the API takes, and back', () => {
    expect(guardOf(guardDraft(DEFAULT_GUARD))).toEqual({ guard: DEFAULT_GUARD });
    expect(guardOf({ enabled: true, alert: '12.5', reduce: '6', share: '50' })).toEqual({
      guard: { enabled: true, alertBps: 1250, reduceBps: 600, reducePercent: 50 },
    });
  });

  it('says what is wrong with the typed thresholds', () => {
    const draft = guardDraft(DEFAULT_GUARD);
    expect(guardOf({ ...draft, alert: '1' })).toEqual({ problem: 'Alert between 2% and 50%' });
    expect(guardOf({ ...draft, reduce: '10' })).toEqual({ problem: 'Reduce closer to liquidation than the alert' });
    expect(guardOf({ ...draft, reduce: 'x' })).toEqual({ problem: 'Reduce at 1% or more' });
    expect(guardOf({ ...draft, share: '5' })).toEqual({ problem: 'Close between 10% and 100% each time' });
  });
});

describe('flatten', () => {
  it('says how it goes', () => {
    expect(flattenNotice(flatten).tone).toBe('warning');
    const done = flattenNotice({ ...flatten, status: 'done', finishedAt: '2026-12-16T10:00:30.000Z' });
    expect(done.tone).toBe('info');
    expect(done.text).toMatch(/^Flat at .+: orders cancelled, 2 positions closed\.$/u);
    expect(flattenNotice({ ...flatten, status: 'done', positions: 0 }).text).toBe(
      'Flat: orders cancelled, nothing was open.',
    );
    expect(flattenNotice({ ...flatten, status: 'failed', reason: 'the signer is not available' })).toEqual({
      tone: 'error',
      text: 'Flatten did not finish: the signer is not available. Check what is left and close it.',
    });
  });
});
