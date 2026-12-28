import type { FundingTrialSummary, OperatorFundingOrdersResponse } from '@defigents/api-contract';
import { describe, expect, it } from 'vitest';
import { fundingTrialOf, ordersTrial } from './funding-trials.ts';
import { statusText } from './trials.ts';

const FUNDING: FundingTrialSummary = {
  id: '11111111-1111-4111-8111-111111111111',
  objective: 'income',
  capital: '1000',
  venues: ['aster', 'lighter'],
  status: 'running',
  createdAt: '2026-12-01T00:00:00.000Z',
  steppedAt: '2026-12-11T00:00:00.000Z',
  stoppedAt: null,
  equity: '1002',
  result: '2',
  funding: '3',
  fees: '1',
  transferCosts: '0',
  pointsVolume: '10000',
  open: 2,
  closed: 1,
};

describe('a funding trial', () => {
  it('runs four weeks, then is held against a deposit', () => {
    const early = fundingTrialOf(FUNDING, Date.parse(FUNDING.steppedAt ?? ''));
    expect(early).toMatchObject({ verdict: { label: 'Too early' }, missing: '18 more days.' });
    expect(early.soFar).toBe('+0.2% of the capital, +7.3% a year at this pace, with 2 pairs open and 1 closed.');
    expect(early.result).toEqual({ kind: 'gain', value: 2, text: '+$2.00', note: '+0.2% of $1,000' });
    expect(statusText(early)).toBe('Answer around Dec 29');
    const done = { ...FUNDING, steppedAt: '2026-12-29T00:00:00.000Z' };
    expect(fundingTrialOf({ ...done, result: '6' }).verdict.label).toBe('Beats a deposit');
    expect(fundingTrialOf(done)).toMatchObject({ verdict: { label: 'Below a deposit' }, needsYou: 'Ready to decide' });
    expect(fundingTrialOf({ ...done, objective: 'points' }).verdict.label).toBe('Ready to judge');
  });

  it('says what the volume for points costs', () => {
    const trial = fundingTrialOf({ ...FUNDING, objective: 'points', result: '-5' });
    expect([trial.group, fundingTrialOf(FUNDING).group]).toEqual(['points', 'funding']);
    expect(trial.soFar).toContain('$50.00 spent for every $100,000 traded');
  });

  it('waits for its first pair, and ends when stopped', () => {
    const waiting = fundingTrialOf({ ...FUNDING, open: 0, closed: 0, steppedAt: null, result: '0' });
    expect(waiting).toMatchObject({ verdict: { label: 'Waiting' }, result: null });
    expect(waiting.missing).toContain('72 hours');
    expect(fundingTrialOf({ ...FUNDING, status: 'stopped' })).toMatchObject({
      verdict: { label: 'Stopped' },
      finished: true,
      goals: [],
      answerAt: null,
    });
  });
});

describe('the limit orders', () => {
  const base = { days: 30, notional: '1000', waitMinutes: 25, hedgeMinutes: 5, unknown: 0 };
  const summary: NonNullable<OperatorFundingOrdersResponse['summary']> = {
    probes: 200,
    both: 50,
    one: 100,
    none: 50,
    marketCost: 0.001,
    limitCost: 0.002,
    yearlyGain: -0.02,
    venues: [],
  };

  it('are judged after about a week of pairs', () => {
    const early = ordersTrial(
      { ...base, summary: { ...summary, probes: 1000 } },
      Date.parse('2026-12-26T00:00:00.000Z'),
    );
    expect(early.answerAt).toBe(Date.parse('2026-12-29T12:00:00.000Z'));
    expect(early).toMatchObject({ verdict: { label: 'Too early' }, result: { text: '−2%' } });
    expect(early.soFar).toBe('Both sides filled in 5% of 1,000 pairs. Limit orders would have cost 2% a year.');
    expect(early.missing).toBe('1,000 more pairs, about a week of them in all.');
    expect(ordersTrial({ ...base, summary: { ...summary, probes: 2100 } }).verdict.label).toBe('Not worth it');
    expect(ordersTrial({ ...base, summary: { ...summary, probes: 2100, yearlyGain: 0.01 } }).verdict.label).toBe(
      'Worth it',
    );
  });

  it('say so before the first ones are over', () => {
    expect(ordersTrial({ ...base, summary: null })).toMatchObject({
      result: null,
      soFar: 'The first pairs are being tried.',
    });
  });
});
