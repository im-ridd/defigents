import type { BotView, OperatorStrategy } from '@defigents/api-contract';
import { describe, expect, it } from 'vitest';
import { backtestPace, candlesText, evidenceNote, strategyTrial } from './strategy-trials.ts';
import { progressShare, progressText, statusText } from './trials.ts';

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
  venue: 'hyperliquid',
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
  it('says how long its candles are', () => {
    expect(['1h', '15m', '4h', '1d', '1w'].map(candlesText)).toEqual([
      '1-hour candles',
      '15-minute candles',
      '4-hour candles',
      'daily candles',
      '1w candles',
    ]);
  });

  it('has no result before it trades, and one as soon as a position is open', () => {
    expect(strategyTrial(STRATEGY, [{ ...BOT, trades: 0, result: '0' }], NOW).result).toBeNull();
    expect(strategyTrial(STRATEGY, [{ ...BOT, trades: 0, result: '1.5' }], NOW).result?.text).toBe('+$1.50');
  });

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
    expect(trial.setup).toBe('Paper · BTC · 1-hour candles');
    expect(trial.verdict.label).toBe('Too early');
    expect(trial.result).toEqual({ kind: 'gain', value: 4, text: '+$4.00', note: '+0.4% of $1,000' });
    expect(progressText(trial.goals)).toBe('3 of 30 days · 1 of 10 trades');
    expect(progressShare(trial.goals)).toBeCloseTo(0.1);
    expect(trial.soFar).toBe(
      '+0.4% in 3 days with simulated money, 1 trade closed. On past prices it made +32% on BTC.',
    );
    // 60 trades in 364 days: 5 a month, so 9 more take longer than the 27 days left.
    expect(trial.missing).toBe(
      '27 more days and 9 more closed trades. In the backtest it closed 5 a month on these markets: that takes about 8 weeks.',
    );
    expect(statusText(trial)).toBe('Answer around Feb 19');
  });

  it('is judged on its result once there is enough of it', () => {
    const old = { ...BOT, createdAt: '2026-11-01T00:00:00.000Z', trades: 12 };
    expect(strategyTrial(STRATEGY, [old], NOW).verdict.label).toBe('In profit');
    expect(strategyTrial(STRATEGY, [{ ...old, result: '-1' }], NOW).verdict.label).toBe('Not in profit');
    expect(strategyTrial(STRATEGY, [old], NOW)).toMatchObject({
      missing: 'Nothing: there is enough to decide.',
      needsYou: 'Ready to decide',
      answerAt: null,
    });
  });

  it('looks at the real funds first', () => {
    const live: BotView = {
      ...BOT,
      mode: 'live',
      params: { ...BOT.params, market: 'ETH', budget: '160' },
      result: '-1.6',
    };
    const trial = strategyTrial({ ...STRATEGY, stage: 'live' }, [BOT, live], NOW);
    expect(trial.setup).toBe('Live · ETH · 1-hour candles');
    expect(trial.result).toEqual({ kind: 'gain', value: -1.6, text: '−$1.60', note: '−1% of $160' });
    expect(trial.realFunds).toBe(true);
    expect(trial.soFar).toContain('with real funds');
    // No backtest on that market: no guess of the time.
    expect(trial.missing).toBe('27 more days and 9 more closed trades.');
    expect(statusText(trial)).toBe('3 of 30 days · 1 of 10 trades to decide');
  });

  it('does not count the same signals twice when a copy trades on another DEX', () => {
    const copy: BotView = { ...BOT, venue: 'pacifica', result: '7', trades: 1 };
    expect(strategyTrial(STRATEGY, [BOT, copy], NOW)).toEqual(strategyTrial(STRATEGY, [BOT], NOW));
    expect(strategyTrial(STRATEGY, [copy], NOW).result?.value).toBe(7);
    expect(evidenceNote([BOT, copy])).toContain('counts the ones on Hyperliquid');
    expect([evidenceNote([BOT]), evidenceNote([copy]), evidenceNote([])]).toEqual([undefined, undefined, undefined]);
  });

  it('says when nothing runs, and what is wrong', () => {
    expect(strategyTrial(STRATEGY, [], NOW)).toMatchObject({
      setup: 'Paper · 1-hour candles',
      verdict: { label: 'No bot running' },
      result: null,
      goals: [],
      needsYou: 'Start a bot',
      soFar: 'On past prices it made +32% on BTC.',
    });
    const label = (change: Partial<OperatorStrategy>): string =>
      strategyTrial({ ...STRATEGY, ...change }, [BOT], NOW).verdict.label;
    expect(label({ changed: true })).toBe('Changed');
    expect(strategyTrial({ ...STRATEGY, stage: 'backtest' }, [], NOW).needsYou).toBeNull();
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
  });

  it('is told in plain words, or with its own summary', () => {
    expect(strategyTrial(STRATEGY, [], NOW).guide).toMatchObject({
      what: expect.stringContaining('highest of the last 3 days') as string,
      how: 'Buys new highs. It decides on 1-hour candles.',
    });
    expect(strategyTrial({ ...STRATEGY, id: 'new-one' }, [], NOW).guide).toMatchObject({
      what: 'Buys new highs.',
      example: null,
    });
  });
});
