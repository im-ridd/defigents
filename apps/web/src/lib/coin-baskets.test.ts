import type { CoinBasketSummary } from '@defigents/api-contract';
import { describe, expect, it } from 'vitest';
import { coinBasketOf, firstOrders, nextRanking, yearlyFunding } from './coin-baskets.ts';
import { formatDateTime } from './format.ts';
import { costPerThousand } from './held-coins.ts';
import { progressText } from './trials.ts';

const MONDAY = '2026-12-28T00:00:00.000Z';
const FIVE_WEEKS_LATER = '2027-02-01T00:04:00.000Z';
const HALF_A_YEAR_LATER = '2027-06-29T00:04:00.000Z';

/** Five weeks after its first Monday, a little ahead. */
const BASKET: CoinBasketSummary = {
  id: '33333333-3333-4333-8333-333333333333',
  status: 'running',
  createdAt: '2026-12-24T18:00:00.000Z',
  steppedAt: FIVE_WEEKS_LATER,
  stoppedAt: null,
  capital: '1000',
  equity: '1012.5',
  result: '12.5',
  tradingSince: '2026-12-28T00:04:00.000Z',
  nextReviewAt: '2027-02-08T00:00:00.000Z',
  passed: 0,
  funding: '6.2',
  fees: '1.8',
  crossing: '1.4',
  traded: '4000',
  stops: 0,
  long: 10,
  short: 10,
  fall: 0.01,
  deepest: 0.043,
};
const NEW: CoinBasketSummary = {
  ...BASKET,
  steppedAt: null,
  equity: '1000',
  result: '0',
  tradingSince: null,
  nextReviewAt: MONDAY,
  funding: '0',
  fees: '0',
  crossing: '0',
  traded: '0',
  long: 0,
  short: 0,
  fall: 0,
  deepest: 0,
};

describe('a basket of coins in the Lab', () => {
  it('says when its first positions open', () => {
    const trial = coinBasketOf({ ...NEW, nextReviewAt: '2099-01-05T00:00:00.000Z' });
    expect(trial.next).toEqual({ at: Date.parse('2099-01-05T00:00:00.000Z'), what: 'opens its first positions' });
    expect(trial.answerAt).toBeCloseTo(Date.parse('2099-07-06T00:00:00.000Z'), -3);
    expect(trial).toMatchObject({ verdict: { label: 'Waiting' }, result: null, finished: false });
    expect(trial.soFar).toBe('It has not opened a position yet.');
    const day = formatDateTime('2099-01-05T00:00:00.000Z');
    expect(trial.missing).toBe(`26 more weeks, about 6 months. The first positions open on ${day}.`);
    expect(firstOrders(MONDAY, Date.parse(MONDAY) + 60_000)).toContain('as soon as it has read the market');
  });

  it('tells the result, what is held and whether the funding pays the costs', () => {
    const trial = coinBasketOf(BASKET);
    expect(trial).toMatchObject({
      verdict: { label: 'Too early' },
      result: { value: 12.5, text: '+$12.50', note: '+1.25% of $1,000' },
      needsYou: null,
      setup: 'Paper · 1,000 USDC on Hyperliquid · ranked every Monday',
    });
    expect(progressText(trial.goals)).toBe('5 of 26 weeks');
    expect(trial.soFar).toBe(
      '+1.25% of the capital in 5 weeks, with 10 coins long and 10 short. The funding paid the costs and left $3.00.',
    );
    expect(trial.next?.what).toBe('changes its coins');
    expect(trial.missing).toBe('21 more weeks, about 5 months.');
    expect(costPerThousand(BASKET)).toBeCloseTo(0.8);
    expect(costPerThousand(NEW)).toBeNull();
  });

  it('counts the stops and the Mondays without enough coins', () => {
    const { soFar } = coinBasketOf({ ...BASKET, stops: 1, passed: 2, funding: '1.2' });
    expect(soFar).toContain('The funding is $2.00 short of the costs. 1 position closed by the 50% stop.');
    expect(soFar).toContain('2 Mondays with too few coins to choose from.');
  });

  it('is given up at any time once it fell more than 20% from its highest', () => {
    const trial = coinBasketOf({ ...BASKET, deepest: 0.213 });
    expect(trial.verdict).toEqual({ label: 'Fell too much', tone: 'bad' });
    expect(trial.needsYou).toBe('Ready to decide');
    expect(trial.missing).toBe('Nothing: it fell 21.3% from its highest, and 20% was the limit.');
    expect(coinBasketOf({ ...BASKET, deepest: 0.2 }).verdict.label).toBe('Too early');
  });

  it('is judged after half a year', () => {
    const later = { ...BASKET, steppedAt: HALF_A_YEAR_LATER };
    expect(coinBasketOf(later).verdict).toEqual({ label: 'Not ruled out', tone: 'good' });
    const lost = coinBasketOf({ ...later, result: '-121' });
    expect(lost.verdict).toEqual({ label: 'Ruled out', tone: 'bad' });
    expect(lost.missing).toBe('Nothing: there is enough to decide. It lost more than 12%.');
    const unpaid = coinBasketOf({ ...later, funding: '3.1' });
    expect(unpaid.missing).toBe('Nothing: there is enough to decide. The funding did not pay the costs.');
  });

  it('ends when it is stopped', () => {
    expect(coinBasketOf({ ...BASKET, status: 'stopping' }).verdict.label).toBe('Stopping');
    const trial = coinBasketOf({ ...BASKET, status: 'stopped', long: 0, short: 0 });
    expect(trial).toMatchObject({ verdict: { label: 'Stopped' }, finished: true, missing: 'Nothing: it was stopped.' });
    expect(trial.soFar).not.toContain('long');
    expect(trial).toMatchObject({ goals: [], answerAt: null, next: null });
  });

  it('says when the coins change', () => {
    const monday = Date.parse('2027-02-08T00:00:00.000Z');
    const day = formatDateTime('2027-02-08T00:00:00.000Z');
    expect(nextRanking(BASKET, monday - 60_000)).toBe(`Ranked again on ${day}.`);
    expect(nextRanking(BASKET, monday + 60_000)).toBe('The coins are being ranked again now.');
    expect(nextRanking({ nextReviewAt: null })).toBeUndefined();
  });

  it('gives a week of funding as a yearly rate', () => {
    expect(yearlyFunding({ funding: '0.007' })).toBeCloseTo(0.365);
  });
});
