import type { OperatorPointsPlansResponse, PointsPlanSummary } from '@defigents/api-contract';
import { describe, expect, it } from 'vitest';
import {
  costPerThousand,
  lookedPair,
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
  campaign: 'pacifica',
  opposite: 'hyperliquid',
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
  done: '3000',
  due: '3000',
  total: '12000',
  spent: '1.77',
  open: 3,
  opened: 3,
  slots: 3,
};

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
  plans: [],
};

describe('the form of a points plan', () => {
  it('starts from a weekly volume until the end of next month', () => {
    expect(planDraft(OVERVIEW, NOW)).toEqual({
      campaign: 'pacifica',
      opposite: 'hyperliquid',
      volume: '2000',
      everyDays: '7',
      until: '2027-01-31',
      maxCost: '15',
    });
    expect(planDraft(OVERVIEW, Date.parse('2027-01-31T10:00:00Z')).until).toBe('2027-02-28');
  });

  it('proposes a campaign without a plan', () => {
    expect(planDraft({ ...OVERVIEW, plans: [PLAN] }, NOW).campaign).toBe('arch');
    expect(planDraft({ ...OVERVIEW, plans: [{ ...PLAN, status: 'stopped' }] }, NOW).campaign).toBe('pacifica');
    expect(planDraft({ ...OVERVIEW, plans: [PLAN, { ...PLAN, campaign: 'arch' }] }, NOW).campaign).toBe('pacifica');
  });

  it('says how many rounds it makes and what their fees come to', () => {
    const draft = planDraft(OVERVIEW, NOW);
    const estimate = planEstimate(draft, OVERVIEW, NOW);
    expect(estimate).toMatchObject({ rounds: 6, volume: 12_000 });
    // 0.04% on Pacifica and 0.045% on Hyperliquid.
    expect(estimate?.fees).toBeCloseTo(10.2);
    const cheaper = planEstimate({ ...draft, campaign: 'arch', opposite: 'lighter' }, OVERVIEW, NOW);
    expect(cheaper?.fees).toBeCloseTo(2.4);
  });

  it('counts no last round too short to hold its pairs', () => {
    const roundsUntil = (until: string) => planEstimate({ ...planDraft(OVERVIEW, NOW), until }, OVERVIEW, NOW)?.rounds;
    // Five weeks end on 28 January in the afternoon: another round needs a quarter of a week.
    expect(['2027-01-28', '2027-01-29', '2027-01-30'].map(roundsUntil)).toEqual([5, 5, 6]);
    expect(roundsUntil('2026-12-27')).toBe(1);
  });

  it.each([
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
    expect(body).toMatchObject({ campaign: 'pacifica', volume: '2000', everyDays: 7, maxCost: '12.5' });
  });
});

describe('how a points plan goes', () => {
  it('tells the volume, its cost and the rounds left before judging it', () => {
    const trial = pointsPlanOf(PLAN);
    expect(trial).toMatchObject({
      name: 'Points on Pacifica',
      setup: 'Paper · $2,000 every 7 days, against Hyperliquid',
      verdict: { label: 'Too early' },
      figure: '−$1.77',
      resultNote: 'of $15 at most',
      missing: '2 more full rounds, about 2 weeks.',
      finished: false,
    });
    expect(trial.result).toBeCloseTo(-1.77);
    expect(trial.soFar).toBe(
      '$3,000.00 of $12,000 traded on Pacifica, for $1.77 of the $15 allowed. Round 2 of 6, with 3 pairs open.',
    );
    expect(progressText(trial.goals)).toBe('1 of 3 full rounds');
  });

  it('says so when the funding covers more than the costs, and when a round was skipped', () => {
    const past = { full: 1, partial: 0, skipped: 1 };
    const trial = pointsPlanOf({ ...PLAN, spent: '-0.42', past });
    expect(trial).toMatchObject({ figure: '+$0.42', resultNote: 'ahead so far' });
    expect(trial.soFar).toContain('and it is $0.42 ahead.');
    expect(trial.soFar).toContain('1 round skipped.');
  });

  it('is judged after three full rounds, or after as many as a short plan has', () => {
    const past = { full: 3, partial: 1, skipped: 0 };
    expect(pointsPlanOf({ ...PLAN, past }).verdict.label).toBe('Ready to judge');
    expect(pointsPlanOf({ ...PLAN, past }).missing).toBe('Nothing: there is enough to decide.');
    expect(pointsPlanOf({ ...PLAN, rounds: 2 }).verdict.label).toBe('Ready to judge');
    expect(progressText(pointsPlanOf({ ...PLAN, rounds: 1 }).goals)).toBe('1 of 1 full rounds');
  });

  it('waits for its first pair', () => {
    const past = { full: 0, partial: 0, skipped: 0 };
    const waiting = pointsPlanOf({ ...PLAN, done: '0', spent: '0', round: 1, open: 0, opened: 0, past });
    expect(waiting).toMatchObject({ verdict: { label: 'Waiting' }, result: null });
    expect(waiting.figure).toBeUndefined();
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
    expect(volumeLeft(PLAN)).toBe('of $12,000, $9K to go');
    expect(volumeLeft({ ...PLAN, done: '2900' })).toBe('of $12,000, $9.1K to go');
    expect(volumeLeft({ ...PLAN, done: '2333' })).toBe('of $12,000, $9K to go and $667 missed');
    expect(volumeLeft({ ...PLAN, done: '0', due: '1000' })).toBe('of $12,000, $12K to go');
    expect(volumeLeft({ ...PLAN, status: 'stopped' })).toBe('of $12,000, $9K not made');
    expect(volumeLeft({ ...PLAN, status: 'stopped', done: '12010' })).toBe('of $12,000');
    expect(roundsShort(PLAN)).toBe('no round short of pairs');
    expect(roundsShort({ past: { full: 1, partial: 1, skipped: 0 } })).toBe('1 round short of pairs');
  });

  it('says what a thousand dollars of volume cost', () => {
    expect(costPerThousand(PLAN)).toBeCloseTo(0.59);
    expect(costPerThousand({ spent: '-3', done: '3000' })).toBeCloseTo(-1);
    expect(costPerThousand({ spent: '0', done: '0' })).toBeNull();
  });

  it('tells which pairs of the last look would fit', () => {
    const pair = { coin: 'SOL', short: 'pacifica', long: 'hyperliquid', spread: 0.1 };
    const look = { allowed: '0.83' };
    expect(lookedPair({ ...pair, cost: '0.60' }, look)).toEqual({ text: 'Costs $0.60', fits: true });
    expect(lookedPair({ ...pair, cost: '-0.20' }, look)).toEqual({ text: 'Earns $0.20', fits: true });
    expect(lookedPair({ ...pair, cost: '1.64' }, look)).toEqual({ text: 'Costs $1.64', fits: false });
    expect(lookedPair({ ...pair, cost: null }, look)).toEqual({ text: 'Too few orders', fits: false });
  });
});
