import type { BotStrategy, BotVenueChoice } from '@defigents/api-contract';
import { describe, expect, it } from 'vitest';
import {
  budgetOf,
  capWarning,
  fundsWarning,
  liveTerms,
  marketChoices,
  modeNote,
  noWalletNote,
  riskNote,
  startDraft,
  suggestedBudget,
  venueChoices,
  venueFor,
  withMode,
} from './start-bot.ts';

const STRATEGY: BotStrategy = {
  id: 'trend-following',
  version: 1,
  name: 'Trend following',
  summary: 'Follows the trend.',
  timeframe: '4h',
  markets: ['BTC', 'ETH'],
  budget: { min: '50', max: '5000' },
  risk: 'medium',
  sides: ['both', 'long', 'short'],
  defaultSides: 'both',
  paperOnly: false,
  stage: 'published',
  modes: ['paper', 'live'],
  phases: ['bull', 'bear'],
  limits: {
    dailyLoss: 0.05,
    totalLoss: 0.25,
    risk: {
      low: { perTrade: 0.005, leverage: 2 },
      medium: { perTrade: 0.01, leverage: 3 },
      high: { perTrade: null, leverage: 3 },
    },
  },
};
const CAP = '500';

describe('the draft of a new bot', () => {
  it('starts in paper, or as the bot it replaces was set up', () => {
    expect(startDraft(STRATEGY, CAP)).toEqual({
      mode: 'paper',
      venue: 'hyperliquid',
      walletId: '',
      strategy: 'trend-following@1',
      market: 'BTC',
      budget: '1000',
      risk: 'medium',
      sides: 'both',
    });
    const asked = {
      mode: 'live',
      venue: 'pacifica',
      walletId: 'w-1',
      market: 'ETH',
      budget: '80',
      risk: 'low',
      sides: 'long',
    } as const;
    expect(startDraft(STRATEGY, CAP, asked)).toEqual({ ...asked, strategy: 'trend-following@1' });
  });

  it('keeps to what the strategy allows', () => {
    const paperOnly: BotStrategy = { ...STRATEGY, modes: ['paper'] };
    const asked = { mode: 'live', market: 'SOL', risk: 'wild', sides: 'none' } as const;
    expect(startDraft(paperOnly, CAP, asked)).toMatchObject({
      mode: 'paper',
      market: 'BTC',
      risk: 'medium',
      sides: 'both',
    });
  });

  it('suggests a live budget whose orders fit the cap, and follows the mode until one is typed', () => {
    expect(suggestedBudget(STRATEGY, 'live', CAP)).toBe('160');
    expect(suggestedBudget({ ...STRATEGY, budget: { min: '200', max: '5000' } }, 'live', CAP)).toBe('200');
    const paper = { ...startDraft(STRATEGY, CAP), market: 'all' };
    expect(withMode(paper, 'live', STRATEGY, CAP)).toMatchObject({ mode: 'live', budget: '160', market: 'BTC' });
    expect(withMode({ ...paper, budget: '70' }, 'live', STRATEGY, CAP).budget).toBe('70');
  });

  it('trades on another DEX only in the modes open there', () => {
    const venues: BotVenueChoice[] = [
      { slug: 'hyperliquid', modes: ['paper', 'live'] },
      { slug: 'pacifica', modes: ['paper'] },
    ];
    expect(venueChoices(venues, 'paper')).toEqual(['hyperliquid', 'pacifica']);
    expect(venueChoices(venues, 'live')).toEqual(['hyperliquid']);
    const paper = startDraft(STRATEGY, CAP, { venue: 'pacifica' });
    expect(venueFor(venues, paper)).toBe('pacifica');
    expect(venueFor(venues, withMode(paper, 'live', STRATEGY, CAP))).toBe('hyperliquid');
  });

  it('offers every market at once only to paper bots of the lab', () => {
    const values = (mode: 'paper' | 'live', lab: boolean) => marketChoices(STRATEGY, mode, lab).map((m) => m.value);
    expect(values('paper', true)).toEqual(['BTC', 'ETH', 'all']);
    expect(values('live', true)).toEqual(['BTC', 'ETH']);
    expect(values('paper', false)).toEqual(['BTC', 'ETH']);
  });
});

describe('what the form says before the start', () => {
  it('puts the losses and the largest order in dollars', () => {
    expect(liveTerms(STRATEGY.limits, 'medium', '150')).toEqual({
      largestOrder: '$450.00',
      dailyLoss: '$7.50',
      totalLoss: '$37.50',
    });
    expect(liveTerms(STRATEGY.limits, 'medium', 'abc')).toBeNull();
    expect([budgetOf(''), budgetOf('0'), budgetOf(' 12.5 ')]).toEqual([null, null, 12.5]);
  });

  it('explains the risk level', () => {
    expect(riskNote(STRATEGY.limits, 'medium')).toBe('About 1% of the budget at stake per trade, up to 3x leverage.');
    expect(riskNote(STRATEGY.limits, 'high')).toBe('Up to 3x leverage.');
  });

  it('warns of a budget whose orders pass the cap, or that the wallet does not hold', () => {
    expect(capWarning(STRATEGY.limits, 'medium', '166', CAP)).toBeNull();
    expect(capWarning(STRATEGY.limits, 'medium', '200', CAP)).toContain('Up to $166 every entry fits');
    expect(capWarning(STRATEGY.limits, 'low', '200', CAP)).toBeNull();
    expect(fundsWarning('150', 312.4, 'Hyperliquid')).toBeNull();
    expect(fundsWarning('150', null, 'Hyperliquid')).toBeNull();
    expect(fundsWarning('400', 312.4, 'Pacifica')).toContain('$312.40 on Pacifica');
  });

  it('says whose money and whose prices it uses', () => {
    expect(modeNote('live', 'hyperliquid')).toBe('Trades real USDC on Hyperliquid.');
    expect(modeNote('paper', 'hyperliquid')).toBe('Follows the real market with simulated money.');
    expect(modeNote('paper', 'pacifica')).toBe(
      'Simulated money, with Pacifica’s prices and fees. It decides on Hyperliquid’s candles, like its backtests.',
    );
  });

  it('says why there is no wallet to choose', () => {
    expect(noWalletNote('paper', 'pacifica', false)).toContain('has room for another paper bot');
    expect(noWalletNote('live', 'hyperliquid', false)).toContain('a managed wallet of its own');
    expect(noWalletNote('paper', 'pacifica', true)).toContain('can have an account on Pacifica');
  });
});
