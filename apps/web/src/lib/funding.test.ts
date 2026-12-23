import { describe, expect, it } from 'vitest';
import { fundingEventLook, pointsCost, trialDays, yearlyResult } from './funding.ts';

const TRIAL = {
  result: '10',
  capital: '1000',
  createdAt: '2026-12-01T00:00:00.000Z',
  steppedAt: '2026-12-11T00:00:00.000Z',
};

describe('the result of a funding trial', () => {
  it('reads as a yearly rate once a few days have passed', () => {
    expect(trialDays(TRIAL)).toBe(10);
    expect(yearlyResult(TRIAL)).toBeCloseTo(36.5);
    expect(yearlyResult({ ...TRIAL, steppedAt: '2026-12-02T00:00:00.000Z' })).toBeNull();
    expect(yearlyResult({ ...TRIAL, steppedAt: null })).toBeNull();
  });

  it('says what the volume that makes points cost', () => {
    expect(pointsCost({ result: '-5', pointsVolume: '10000' })).toBeCloseTo(50);
    expect(pointsCost({ result: '5', pointsVolume: '10000' })).toBeCloseTo(-50);
    expect(pointsCost({ result: '5', pointsVolume: '0' })).toBeNull();
  });

  it('names what happened', () => {
    expect(fundingEventLook('skipped').label).toBe('Left out');
    expect(fundingEventLook('new-kind')).toEqual({ label: 'new-kind', tone: 'neutral' });
  });
});
