import type { IchimokuSummary } from '@defigents/api-contract';
import { describe, expect, it } from 'vitest';
import { formatDateTime } from './format.ts';
import { coinText, firstSignals, ichimokuEventLook, ichimokuOf, metText, nextLook } from './ichimoku.ts';

const FAR = '2099-01-05T00:00:00.000Z';

/** Five weeks after its first night, a little ahead. */
const TRIAL: IchimokuSummary = {
  id: '44444444-4444-4444-8444-444444444444',
  status: 'running',
  createdAt: '2026-12-27T18:00:00.000Z',
  steppedAt: '2027-02-01T00:08:00.000Z',
  stoppedAt: null,
  capital: '1000',
  equity: '1012.5',
  result: '12.5',
  tradingSince: '2026-12-28T00:08:00.000Z',
  nextReviewAt: '2027-02-02T00:00:00.000Z',
  crowdedOut: 0,
  funding: '-1.2',
  fees: '1.8',
  crossing: '1.4',
  traded: '4000',
  stops: 0,
  long: 3,
  short: 7,
  fall: 0.01,
  deepest: 0.243,
};
const NEW: IchimokuSummary = { ...TRIAL, tradingSince: null, steppedAt: null, nextReviewAt: FAR, long: 0, short: 0 };

describe('an Ichimoku trial in the Lab', () => {
  it('says when it looks for its first positions', () => {
    const trial = ichimokuOf(NEW);
    expect(trial).toMatchObject({ group: 'trading', verdict: { label: 'Waiting' }, result: null });
    expect(trial.next).toEqual({ at: Date.parse(FAR), what: 'looks for its first positions' });
    expect(trial.missing).toBe(
      `26 more weeks, about 6 months. It looks for its first positions on ${formatDateTime(FAR)}.`,
    );
    expect(firstSignals(FAR, Date.parse(FAR) + 60_000)).toContain('as soon as it has read the market');
  });

  it('tells the result and what is held, and leaves its nightly look out of the next steps', () => {
    const trial = ichimokuOf(TRIAL);
    expect(trial).toMatchObject({ verdict: { label: 'Too early' }, next: null, needsYou: null });
    expect(trial.soFar).toBe('+1.25% of the capital in 5 weeks, with 3 coins long and 7 short.');
    expect(ichimokuOf({ ...TRIAL, long: 0, short: 0 }).soFar).toContain('with nothing open.');
    expect(ichimokuOf({ ...TRIAL, stops: 1, crowdedOut: 2 }).soFar).toContain(
      '1 position closed by the safety stop. 2 signals skipped, as all ten places were taken.',
    );
  });

  it('is given up over 25% from its highest, or with 12% lost after half a year', () => {
    const fell = ichimokuOf({ ...TRIAL, deepest: 0.26 });
    expect(fell.verdict.label).toBe('Fell too much');
    expect(fell.missing).toBe('Nothing: it fell 26% from its highest, and 25% was the limit.');
    const later = { ...TRIAL, steppedAt: '2027-06-29T00:08:00.000Z' };
    expect(ichimokuOf({ ...later, result: '-119' }).verdict.label).toBe('Not ruled out');
    expect(ichimokuOf({ ...later, result: '-121' })).toMatchObject({
      verdict: { label: 'Ruled out' },
      needsYou: 'Ready to decide',
    });
  });

  it('calls the review of the coins by its rhythm', () => {
    expect(ichimokuEventLook('reviewed').label).toBe('Daily look');
    expect(ichimokuEventLook('opened').label).toBe('Opened');
  });

  it('says when it looks again', () => {
    const at = Date.parse(FAR);
    expect(nextLook({ nextReviewAt: FAR }, at - 1)).toBe(`Next look on ${formatDateTime(FAR)}.`);
    expect(nextLook({ nextReviewAt: FAR }, at)).toBe('The coins are being looked at now.');
    expect(nextLook({ nextReviewAt: null })).toBeUndefined();
  });
});

describe('a coin of the day', () => {
  it('says since when it meets all the conditions', () => {
    expect(metText({ missing: [] })).toBe('5 of 5');
    expect(coinText({ side: 'long', missing: [], since: 1 })).toBe('New today');
    expect(coinText({ side: 'short', missing: [], since: 48 })).toBe('For 48 days');
  });

  it('says what it misses, on its own side', () => {
    expect(metText({ missing: ['cloud', 'kijun'] })).toBe('3 of 5');
    expect(coinText({ side: 'long', missing: ['cloud', 'kijun'], since: 0 })).toBe(
      'Missing: price above the cloud, price above the Kijun',
    );
    expect(coinText({ side: 'short', missing: ['ahead'], since: 0 })).toBe('Missing: falling cloud ahead');
  });
});
