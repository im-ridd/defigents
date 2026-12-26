import type { BotView, StrategyRunResult } from '@defigents/api-contract';
import { describe, expect, it } from 'vitest';
import { runLine, runPercent, stageTrack, startChoice, stepLabel, stepQuestion, switchHref } from './strategies.ts';

const RUN: StrategyRunResult = { bots: 3, active: 1, days: 7.9, trades: 5, wins: 2, budget: '3000', result: '-15' };

describe('the stage of a strategy', () => {
  it('shows what is behind, where it is and what is ahead', () => {
    expect(stageTrack({ stage: 'paper', paperOnly: false }).map((s) => s.state)).toEqual([
      'done',
      'done',
      'current',
      'ahead',
      'ahead',
    ]);
    expect(stageTrack({ stage: 'published', paperOnly: false }).at(-1)?.state).toBe('current');
  });

  it('closes live and published to a paper-only one, and has no way on once retired', () => {
    expect(stageTrack({ stage: 'backtest', paperOnly: true }).map((s) => s.state)).toEqual([
      'done',
      'current',
      'ahead',
      'closed',
      'closed',
    ]);
    expect(stageTrack({ stage: 'retired', paperOnly: false })).toEqual([]);
  });

  it('asks before a step, with its warnings', () => {
    expect(stepLabel('live')).toBe('Move to live');
    expect(stepLabel('published')).toBe('Publish');
    const question = stepQuestion('Trend following v1', 'live', ['No paper bot has closed a trade yet']);
    expect(question).toContain('real funds');
    expect(question).toContain('No paper bot has closed a trade yet.');
  });
});

describe('how the bots of a strategy went', () => {
  it('sums them up in a line and as a share of their budgets', () => {
    expect(runLine(RUN)).toBe('3 bots, 1 active · longest 7 days · 5 trades, 40% won');
    expect(runLine({ ...RUN, bots: 1, days: 1, trades: 0, wins: 0 })).toBe(
      '1 bot, 1 active · longest 1 day · 0 trades',
    );
    expect(runPercent(RUN)).toBeCloseTo(-0.5);
  });

  it('says nothing of a result without bots', () => {
    const none = { ...RUN, bots: 0, active: 0, days: 0, trades: 0, wins: 0, budget: '0', result: '0' };
    expect(runLine(none)).toBe('No bots yet');
    expect(runPercent(none)).toBeNull();
  });
});

describe('moving a bot to a newer version', () => {
  const bot = {
    strategy: 'trend-following',
    mode: 'live',
    venue: 'pacifica',
    walletId: 'w-1',
    params: { market: 'ETH', budget: '250.5', risk: 'low', sides: 'long' },
  } as BotView;

  it('opens the form with the new version and the bot’s own settings', () => {
    const [tab, lab] = [false, true].map((inLab) => new URL(switchHref(bot, 2, inLab), 'http://localhost'));
    expect([tab?.pathname, tab?.searchParams.get('tab'), lab?.pathname]).toEqual([
      '/agents',
      'bots',
      '/agents/lab/strategy',
    ]);
    expect(startChoice(tab?.searchParams ?? new URLSearchParams())).toEqual({
      strategy: 'trend-following@2',
      mode: 'live',
      venue: 'pacifica',
      walletId: 'w-1',
      market: 'ETH',
      budget: '250.5',
      risk: 'low',
      sides: 'long',
    });
  });

  it('opens nothing for an address that does not ask, and ignores a mode or a DEX it does not know', () => {
    expect(startChoice(new URLSearchParams('tab=bots'))).toBeNull();
    expect(startChoice(new URLSearchParams('start=breakout@1&mode=wild&venue=wild'))).toEqual({
      strategy: 'breakout@1',
    });
  });
});
