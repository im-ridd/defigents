import type { PointsPlanSummary, TradingGoal } from '@defigents/api-contract';
import { describe, expect, it } from 'vitest';
import { askedByText, goalText, planFor, planProgress } from './trading-goal.ts';

const GOAL: TradingGoal = {
  volumeUsd: '2000',
  everyDays: 7,
  until: '2027-01-31',
  askedBy: 'us',
  campaign: 'arch',
  noPlan: null,
};
const PLAN: PointsPlanSummary = {
  id: '22222222-2222-4222-8222-222222222222',
  campaigns: [
    { venue: 'pacifica', done: '3000' },
    { venue: 'arch', done: '1000' },
  ],
  opposites: ['lighter'],
  volume: '2000',
  everyDays: 7,
  until: '2027-01-31',
  maxCost: '30',
  status: 'running',
  ending: null,
  createdAt: '2026-12-24T16:47:00.000Z',
  steppedAt: null,
  stoppedAt: null,
  capital: '2500',
  equity: '2500',
  result: '0',
  rounds: 6,
  round: 1,
  nextRoundAt: null,
  past: { full: 0, partial: 0, skipped: 0 },
  due: '1000',
  total: '12000',
  spent: '1.77',
  open: 0,
};

describe('the volume of a trading task', () => {
  it('says how much, how often, until when and who asks for it', () => {
    expect(goalText(GOAL)).toBe('$2,000 of volume every 7 days, until Jan 31, 2027');
    expect(goalText({ ...GOAL, volumeUsd: '100', everyDays: 1, until: null })).toBe(
      '$100 of volume every day, with no end announced',
    );
    expect(askedByText(GOAL)).toMatch(/^Our own target/);
    expect(askedByText({ ...GOAL, askedBy: 'campaign' })).toBe('Asked by the campaign.');
  });

  it('finds the plan that makes it, unless it was stopped', () => {
    expect(planFor('arch', [PLAN])).toBe(PLAN);
    expect(planFor('arch', [{ ...PLAN, status: 'stopping' }])).toBeDefined();
    expect(planFor('arch', [{ ...PLAN, status: 'stopped' }])).toBeUndefined();
    expect(planFor('arch', [{ ...PLAN, campaigns: [{ venue: 'pacifica', done: '0' }] }])).toBeUndefined();
  });

  it('tells its own volume and the cost of the whole plan', () => {
    expect(planProgress(PLAN, 'arch')).toBe('$1,000.00 of $12,000 traded on Arch, $1.77 spent in all with Pacifica');
    const three = { ...PLAN, campaigns: [...PLAN.campaigns, { venue: 'imperial', done: '0' }] };
    expect(planProgress(three, 'arch')).toContain('spent in all with Pacifica and Imperial');
    const alone = { ...PLAN, campaigns: [{ venue: 'arch', done: '1000' }], spent: '-0.5' };
    expect(planProgress(alone, 'arch')).toBe('$1,000.00 of $12,000 traded on Arch, $0.50 ahead');
  });
});
