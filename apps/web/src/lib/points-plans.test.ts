import type { OperatorPointsPlansResponse, PointsPlanSummary } from '@defigents/api-contract';
import { describe, expect, it } from 'vitest';
import {
  costPerThousand,
  goalDraft,
  pairCost,
  planBody,
  planDraft,
  planEstimate,
  pointsPlanOf,
  roundsShort,
  volumeLeft,
} from './points-plans.ts';
import { progressText } from './trials.ts';

const NOW = Date.parse('2026-12-24T16:20:00.000Z');

const PLAN: PointsPlanSummary = {
  id: '22222222-2222-4222-8222-222222222222',
  campaigns: [{ venue: 'pacifica', done: '3000' }],
  opposites: ['hyperliquid'],
  volume: '2000',
  everyDays: 7,
  until: '2027-01-31',
  maxCost: '15',
  status: 'running',
  ending: null,
  createdAt: '2026-12-24T16:20:00.000Z',
  steppedAt: '2027-01-01T10:00:00.000Z',
  stoppedAt: null,
  capital: '1250',
  equity: '1249.1',
  result: '-0.9',
  rounds: 6,
  round: 2,
  nextRoundAt: '2027-01-07T16:00:00.000Z',
  past: { full: 1, partial: 0, skipped: 0 },
  due: '3000',
  total: '12000',
  spent: '1.77',
  open: 3,
};
/** On two campaigns, with every venue to choose from. */
const BOTH: PointsPlanSummary = {
  ...PLAN,
  campaigns: [
    { venue: 'pacifica', done: '3000' },
    { venue: 'arch', done: '2333' },
  ],
  opposites: ['hyperliquid', 'lighter'],
  maxCost: '30',
  capital: '2500',
  open: 5,
};
const made = (done: string): Pick<PointsPlanSummary, 'campaigns'> => ({ campaigns: [{ venue: 'pacifica', done }] });

const OVERVIEW: OperatorPointsPlansResponse = {
  available: true,
  campaigns: [
    { id: 'pacifica', takerFee: '0.0004' },
    { id: 'arch', takerFee: '0.0002' },
  ],
  opposites: [
    { id: 'hyperliquid', takerFee: '0.00045' },
    { id: 'lighter', takerFee: '0' },
  ],
  volume: { min: 300, max: 100_000 },
  everyDays: { min: 1, max: 30 },
  shortestHold: 0.25,
  leverage: 2,
  money: 0.625,
  plans: [],
};

describe('the form of a points plan', () => {
  it('starts from a weekly volume until the end of next month', () => {
    expect(planDraft(OVERVIEW, NOW)).toEqual({
      campaigns: ['pacifica', 'arch'],
      opposites: ['hyperliquid', 'lighter'],
      volume: '2000',
      everyDays: '7',
      until: '2027-01-31',
      maxCost: '30',
    });
    expect(planDraft(OVERVIEW, Date.parse('2027-01-31T10:00:00Z')).until).toBe('2027-02-28');
  });

  it('proposes the campaigns without a plan', () => {
    const proposed = (...plans: PointsPlanSummary[]) => planDraft({ ...OVERVIEW, plans }, NOW);
    expect(proposed(PLAN)).toMatchObject({ campaigns: ['arch'], maxCost: '15' });
    expect(proposed({ ...PLAN, status: 'stopped' }).campaigns).toEqual(['pacifica', 'arch']);
    // Nothing left to propose: the API says which one to stop first.
    expect(proposed(BOTH).campaigns).toEqual(['pacifica', 'arch']);
  });

  it('is filled in from the trading task of a card', () => {
    const goal = {
      volumeUsd: '3000',
      everyDays: 14,
      until: '2027-03-31',
      askedBy: 'us',
      campaign: 'arch',
      noPlan: null,
    } as const;
    expect(goalDraft(OVERVIEW, goal, 'arch', NOW)).toEqual({
      campaigns: ['arch'],
      opposites: ['hyperliquid', 'lighter'],
      volume: '3000',
      everyDays: '14',
      until: '2027-03-31',
      maxCost: '15',
    });
    // What a campaign asks for is a minimum: a little more, not to miss it by a few cents.
    expect(goalDraft(OVERVIEW, { ...goal, askedBy: 'campaign' }, 'arch', NOW).volume).toBe('3300');
    // No end announced, or one that passed: the usual one.
    expect(goalDraft(OVERVIEW, { ...goal, until: null }, 'arch', NOW).until).toBe('2027-01-31');
    expect(goalDraft(OVERVIEW, { ...goal, until: '2026-12-23' }, 'arch', NOW).until).toBe('2027-01-31');
    expect(goalDraft(OVERVIEW, { ...goal, until: '2026-12-24' }, 'arch', NOW).until).toBe('2026-12-24');
  });

  it('says how many rounds it makes, the money they take and the least their fees come to', () => {
    const draft = planDraft(OVERVIEW, NOW);
    const estimate = planEstimate(draft, OVERVIEW, NOW);
    expect(estimate).toMatchObject({ rounds: 6, volume: 12_000, money: 2500 });
    // 0.04% on Pacifica and 0.02% on Arch, one against the other.
    expect(estimate?.fees).toBeCloseTo(7.2);
    const alone = (opposites: string[]) =>
      planEstimate({ ...draft, campaigns: ['pacifica'], opposites }, OVERVIEW, NOW);
    expect(alone(['hyperliquid'])).toMatchObject({ money: 1250 });
    expect(alone(['hyperliquid'])?.fees).toBeCloseTo(10.2);
    expect(alone(['hyperliquid', 'lighter'])?.fees).toBeCloseTo(4.8);
    expect(planEstimate({ ...draft, opposites: [] }, OVERVIEW, NOW)?.fees).toBeCloseTo(7.2);
  });

  it('takes a third campaign with its own money and maximum cost', () => {
    const three = { ...OVERVIEW, campaigns: [...OVERVIEW.campaigns, { id: 'imperial', takerFee: '0.0001' }] };
    const draft = planDraft(three, NOW);
    expect(draft).toMatchObject({ campaigns: ['pacifica', 'arch', 'imperial'], maxCost: '45' });
    const estimate = planEstimate(draft, three, NOW);
    expect(estimate).toMatchObject({ money: 3750 });
    expect(estimate?.fees).toBeCloseTo(8.4);
    // The two in the plan that is open already are not proposed again.
    expect(planDraft({ ...three, plans: [BOTH] }, NOW)).toMatchObject({ campaigns: ['imperial'], maxCost: '15' });
  });

  it('counts no last round too short to hold its pairs', () => {
    const roundsUntil = (until: string) => planEstimate({ ...planDraft(OVERVIEW, NOW), until }, OVERVIEW, NOW)?.rounds;
    // Five weeks end on 28 January in the afternoon: another round needs a quarter of a week.
    expect(['2027-01-28', '2027-01-29', '2027-01-30'].map(roundsUntil)).toEqual([5, 5, 6]);
    expect(roundsUntil('2026-12-27')).toBe(1);
  });

  it.each([
    { campaigns: [] },
    { campaigns: ['arch'], opposites: [] },
    { volume: '' },
    { volume: '2,000' },
    { everyDays: '0' },
    { until: '' },
    { until: '2026-12-01' },
    { until: '2026-12-25' },
  ])('has no estimate while it does not make a plan: %o', (change) => {
    expect(planEstimate({ ...planDraft(OVERVIEW, NOW), ...change }, OVERVIEW, NOW)).toBeNull();
  });

  it('is sent as numbers and amounts', () => {
    const body = planBody({ ...planDraft(OVERVIEW, NOW), volume: ' 2000 ', maxCost: '12.5 ' });
    expect(body).toMatchObject({ campaigns: ['pacifica', 'arch'], volume: '2000', everyDays: 7, maxCost: '12.5' });
  });
});

describe('how a points plan goes', () => {
  it('tells the volume, its cost and the rounds left before judging it', () => {
    const trial = pointsPlanOf(PLAN);
    expect(trial).toMatchObject({
      name: 'Points on Pacifica',
      setup: 'Paper · $2,000 every 7 days, against Hyperliquid',
      verdict: { label: 'Too early' },
      result: { value: -1.77, text: '−$1.77', note: 'spent of $15 at most' },
      // The second and the third round: the one going on ends on 7 January.
      answerAt: Date.parse('2027-01-14T16:00:00.000Z'),
      next: { at: Date.parse('2027-01-07T16:00:00.000Z'), what: 'starts its next round' },
      missing: '2 more full rounds, about 2 weeks.',
      finished: false,
    });
    expect(trial.soFar).toBe(
      '$3,000.00 of $12,000 traded on Pacifica, for $1.77 of the $15 allowed. Round 2 of 6, with 3 pairs open.',
    );
    expect(progressText(trial.goals)).toBe('1 of 3 full rounds');
  });

  it('tells each campaign apart, and where the opposite positions can go', () => {
    expect(pointsPlanOf(BOTH)).toMatchObject({
      name: 'Points on Pacifica and Arch',
      setup: 'Paper · $2,000 on each every 7 days, against the cheapest exchange',
      soFar:
        '$3,000.00 on Pacifica and $2,333.00 on Arch, of $12,000 each, for $1.77 of the $30 allowed. ' +
        'Round 2 of 6, with 5 pairs open.',
    });
    expect(pointsPlanOf({ ...BOTH, opposites: [] }).setup).toContain('on each every 7 days, against each other');
    expect(pointsPlanOf({ ...PLAN, opposites: ['hyperliquid', 'lighter'] }).setup).toContain('the cheapest exchange');
  });

  it('says so when the funding covers more than the costs, and when a round was skipped', () => {
    const past = { full: 1, partial: 0, skipped: 1 };
    const trial = pointsPlanOf({ ...PLAN, spent: '-0.42', past });
    expect(trial).toMatchObject({ result: { text: '+$0.42', note: 'ahead so far' } });
    expect(trial.soFar).toContain('and it is $0.42 ahead.');
    expect(trial.soFar).toContain('1 round skipped.');
  });

  it('is judged after three full rounds, or after as many as a short plan has', () => {
    const past = { full: 3, partial: 1, skipped: 0 };
    expect(pointsPlanOf({ ...PLAN, past }).verdict.label).toBe('Ready to judge');
    expect(pointsPlanOf({ ...PLAN, past })).toMatchObject({
      missing: 'Nothing: there is enough to decide.',
      needsYou: 'Ready to decide',
      answerAt: null,
    });
    expect(pointsPlanOf({ ...PLAN, rounds: 2 }).verdict.label).toBe('Ready to judge');
    expect(progressText(pointsPlanOf({ ...PLAN, rounds: 1 }).goals)).toBe('1 of 1 full rounds');
  });

  it('waits for its first pair', () => {
    const past = { full: 0, partial: 0, skipped: 0 };
    const waiting = pointsPlanOf({ ...PLAN, ...made('0'), spent: '0', round: 1, open: 0, past });
    expect(waiting).toMatchObject({ verdict: { label: 'Waiting' }, result: null });
    expect(waiting.missing).toBe(
      '3 more full rounds, about 3 weeks. A pair opens once 72 hours of its funding are known on both exchanges.',
    );
  });

  it('says how it ended', () => {
    const over = (change: Partial<PointsPlanSummary>) => pointsPlanOf({ ...PLAN, status: 'stopped', ...change });
    expect(over({})).toMatchObject({ verdict: { label: 'Stopped' }, finished: true });
    expect(over({ ending: 'budget' })).toMatchObject({ verdict: { label: 'Maximum reached', tone: 'bad' } });
    expect(over({ ending: 'ended' }).missing).toBe('Nothing: its last day passed.');
    expect(over({ round: 6, open: 0 }).soFar).toMatch(/Round 6 of 6\.$/);
    // Its order books could not be read: the pairs close at the next step.
    expect(pointsPlanOf({ ...PLAN, ending: 'budget' }).verdict.label).toBe('Stopping');
    expect(pointsPlanOf({ ...PLAN, status: 'stopping' }).verdict.label).toBe('Stopping');
  });

  it('tells the volume to go from the one missed with a pair, not from prices that moved', () => {
    const left = (done: string, change: Partial<PointsPlanSummary> = {}) =>
      volumeLeft({ ...PLAN, ...change }, { venue: 'pacifica', done });
    expect(left('3000')).toBe('of $12,000, $9K to go');
    expect(left('2900')).toBe('of $12,000, $9.1K to go');
    expect(left('2333')).toBe('of $12,000, $9K to go and $667 missed');
    expect(left('0', { due: '1000' })).toBe('of $12,000, $12K to go');
    expect(left('3000', { status: 'stopped' })).toBe('of $12,000, $9K not made');
    expect(left('12010', { status: 'stopped' })).toBe('of $12,000');
    expect(roundsShort(PLAN)).toBe('no round short of pairs');
    expect(roundsShort({ past: { full: 1, partial: 1, skipped: 0 } })).toBe('1 round short of pairs');
  });

  it('says what a thousand dollars of volume cost', () => {
    expect(costPerThousand(PLAN)).toBeCloseTo(0.59);
    // On all its campaigns together.
    expect(costPerThousand({ ...BOTH, spent: '5.333' })).toBeCloseTo(1);
    expect(costPerThousand({ spent: '-3', ...made('3000') })).toBeCloseTo(-1);
    expect(costPerThousand({ spent: '0', ...made('0') })).toBeNull();
  });

  it('tells what each pair of the last look would have cost', () => {
    expect(['0.60', '-0.20', null].map((cost) => pairCost({ cost }))).toEqual([
      'Costs $0.60',
      'Earns $0.20',
      'Too few orders',
    ]);
  });
});
