import type {
  BotView,
  FundingTrialSummary,
  OperatorFundingOrdersResponse,
  OperatorStrategy,
} from '@defigents/api-contract';
import { describe, expect, it } from 'vitest';
import {
  backtestPace,
  fundingTrialOf,
  ordersTrial,
  progressShare,
  progressText,
  roughTime,
  strategyTrial,
} from './trials.ts';

const NOW = Date.parse('2026-12-26T12:00:00.000Z');
const NO_RUN = { bots: 0, active: 0, days: 0, trades: 0, wins: 0, budget: '0', result: '0' };

const STRATEGY: OperatorStrategy = {
  id: 'breakout',
  version: 1,
  name: 'Breakout',
  summary: 'Buys new highs.',
  timeframe: '1h',
  markets: ['BTC', 'ETH'],
  budget: { min: '50', max: '10000' },
  risk: 'medium',
  sides: ['both'],
  defaultSides: 'both',
  paperOnly: false,
  stage: 'paper',
  stageSince: null,
  modes: ['paper'],
  changed: false,
  results: {
    backtests: [
      {
        market: 'BTC',
        risk: 'high',
        sides: 'both',
        verifyFrom: '2026-01-01T00:00:00.000Z',
        periodTo: '2026-12-31T00:00:00.000Z',
        ranAt: '2026-12-31T00:00:00.000Z',
        totalReturn: 0.324,
        maxDrawdown: 0.1,
        sharpe: 1,
        winRate: 0.4,
        trades: 60,
      },
    ],
    paper: NO_RUN,
    live: NO_RUN,
  },
  savedAt: null,
  next: { to: 'live', missing: ['One of your paper bots must run for 7 days (3 so far)'], warnings: [] },
};

const BOT: BotView = {
  id: '00000000-0000-4000-8000-000000000001',
  walletId: '00000000-0000-4000-8000-000000000002',
  walletName: 'Bots',
  strategy: 'breakout',
  version: 1,
  strategyName: 'Breakout',
  retired: false,
  newerVersion: null,
  params: { market: 'BTC', budget: '1000', risk: 'high', sides: 'both' },
  mode: 'paper',
  status: 'running',
  reason: null,
  createdAt: '2026-12-23T10:00:00.000Z',
  stoppedAt: null,
  equity: '1004',
  result: '4',
  today: '1',
  position: null,
  timeframe: '1h',
  price: '100000',
  plan: null,
  trades: 1,
  closeOnStop: false,
  mandate: null,
};

describe('a strategy under test', () => {
  it('counts only the bots that run it now, and says how long it takes', () => {
    const stopped: BotView = {
      ...BOT,
      status: 'stopped',
      createdAt: '2026-11-01T00:00:00.000Z',
      result: '-90',
      trades: 9,
    };
    const other: BotView = { ...BOT, strategy: 'trend-following', result: '500' };
    const trial = strategyTrial(STRATEGY, [BOT, stopped, other], NOW);
    expect(trial.setup).toBe('Paper · BTC');
    expect(trial.verdict.label).toBe('Too early');
    expect(trial.result).toBeCloseTo(0.4);
    expect(progressText(trial.goals)).toBe('3 of 30 days · 1 of 10 trades');
    expect(progressShare(trial.goals)).toBeCloseTo(0.1);
    expect(trial.soFar).toBe(
      '+0.4% in 3 days with simulated money, 1 trade closed. On past prices it made +32% on BTC.',
    );
    // 60 trades in 364 days: 5 a month, so 9 more take longer than the 27 days left.
    expect(trial.missing).toBe(
      '27 more days and 9 more closed trades. In the backtest it closed 5 a month on these markets: that takes about 8 weeks.',
    );
  });

  it('is judged on its result once there is enough of it', () => {
    const old = { ...BOT, createdAt: '2026-11-01T00:00:00.000Z', trades: 12 };
    expect(strategyTrial(STRATEGY, [old], NOW).verdict.label).toBe('In profit');
    expect(strategyTrial(STRATEGY, [{ ...old, result: '-1' }], NOW).verdict.label).toBe('Not in profit');
    expect(strategyTrial(STRATEGY, [old], NOW).missing).toBe('Nothing: there is enough to decide.');
  });

  it('looks at the real funds first', () => {
    const live: BotView = {
      ...BOT,
      mode: 'live',
      params: { ...BOT.params, market: 'ETH', budget: '160' },
      result: '-1.6',
    };
    const trial = strategyTrial({ ...STRATEGY, stage: 'live' }, [BOT, live], NOW);
    expect(trial.setup).toBe('Live · ETH');
    expect(trial.result).toBeCloseTo(-1);
    expect(trial.soFar).toContain('with real funds');
    // No backtest on that market: no guess of the time.
    expect(trial.missing).toBe('27 more days and 9 more closed trades.');
  });

  it('says when nothing runs, and what is wrong', () => {
    expect(strategyTrial(STRATEGY, [], NOW)).toMatchObject({
      setup: 'Paper',
      verdict: { label: 'No bot running' },
      result: null,
      goals: [],
      soFar: 'On past prices it made +32% on BTC.',
    });
    const label = (change: Partial<OperatorStrategy>): string =>
      strategyTrial({ ...STRATEGY, ...change }, [BOT], NOW).verdict.label;
    expect(label({ changed: true })).toBe('Changed');
    expect(label({ stage: 'backtest' })).toBe('Not started');
    expect(label({ stage: 'retired' })).toBe('Retired');
    expect(strategyTrial({ ...STRATEGY, stage: 'retired' }, [], NOW).finished).toBe(true);
  });

  it('takes the sums of the API for bots of another workspace', () => {
    const paper = { ...NO_RUN, bots: 2, active: 1, days: 8.2, trades: 3, budget: '1000', result: '10' };
    const trial = strategyTrial({ ...STRATEGY, results: { ...STRATEGY.results, paper } }, [], NOW);
    expect(trial.verdict.label).toBe('Too early');
    expect(progressText(trial.goals)).toBe('8 of 30 days · 3 of 10 trades');
  });

  it('knows the pace of its backtests', () => {
    const { backtests } = STRATEGY.results;
    expect(backtestPace(backtests, ['BTC'])).toBeCloseTo(5.02, 1);
    expect(backtestPace(backtests, ['SOL'])).toBeNull();
    expect([roughTime(0.2), roughTime(20), roughTime(213)]).toEqual(['about 1 day', 'about 3 weeks', 'about 7 months']);
  });
});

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
    const early = fundingTrialOf(FUNDING);
    expect(early).toMatchObject({ verdict: { label: 'Too early' }, missing: '18 more days.' });
    expect(early.soFar).toBe('+0.2% of the capital, +7.3% a year at this pace, with 2 pairs open and 1 closed.');
    const done = { ...FUNDING, steppedAt: '2026-12-29T00:00:00.000Z' };
    expect(fundingTrialOf({ ...done, result: '6' }).verdict.label).toBe('Beats a deposit');
    expect(fundingTrialOf(done).verdict.label).toBe('Below a deposit');
    expect(fundingTrialOf({ ...done, objective: 'points' }).verdict.label).toBe('Ready to judge');
  });

  it('says what the volume for points costs', () => {
    const trial = fundingTrialOf({ ...FUNDING, objective: 'points', result: '-5' });
    expect(trial.soFar).toContain('$50.00 spent for every $100,000 traded');
  });

  it('waits for its first pair, and ends when stopped', () => {
    const waiting = fundingTrialOf({ ...FUNDING, open: 0, closed: 0, steppedAt: null, result: '0' });
    expect(waiting).toMatchObject({ verdict: { label: 'Waiting' }, result: null });
    expect(waiting.missing).toContain('72 hours');
    expect(fundingTrialOf({ ...FUNDING, status: 'stopped' })).toMatchObject({
      verdict: { label: 'Stopped' },
      finished: true,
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
    const early = ordersTrial({ ...base, summary });
    expect(early).toMatchObject({ verdict: { label: 'Too early' }, result: -2 });
    expect(early.soFar).toBe('Both sides filled in 25% of 200 pairs. Limit orders would have cost 2% a year.');
    expect(early.missing).toBe('1,800 more pairs, about a week of them in all.');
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
