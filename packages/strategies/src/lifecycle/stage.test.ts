import { describe, expect, it } from 'vitest';
import { catalogStrategy } from '../catalog/index.ts';
import {
  CHANGED_TEXT,
  nextStep,
  sameDefinition,
  startModes,
  startRefusal,
  STRATEGY_STAGES,
  type StageEvidence,
  type StartContext,
} from './stage.ts';

const READY: StageEvidence = {
  paperOnly: false,
  changed: false,
  markets: ['BTC', 'ETH'],
  backtested: ['ETH', 'BTC'],
  paper: { days: 7, trades: 2 },
  live: { days: 7.5, trades: 1 },
};

describe('the stages of a strategy version', () => {
  it('go one at a time up to published, with nothing after it or after retired', () => {
    expect(STRATEGY_STAGES.map((stage) => nextStep(stage, READY)?.to ?? null)).toEqual([
      'backtest',
      'paper',
      'live',
      'published',
      null,
      null,
    ]);
    for (const stage of STRATEGY_STAGES) expect(nextStep(stage, READY)?.missing ?? []).toEqual([]);
  });

  it('asks a backtest of every market before paper', () => {
    expect(nextStep('backtest', { ...READY, backtested: ['BTC'] })?.missing).toEqual(['A completed backtest on ETH']);
  });

  it('asks 7 days of a paper bot before live, and only warns without a closed trade', () => {
    const early = nextStep('paper', { ...READY, paper: { days: 6.9, trades: 0 } });
    expect(early?.missing).toEqual(['One of your paper bots must run for 7 days (6 so far)']);
    const quiet = nextStep('paper', { ...READY, paper: { days: 7, trades: 0 } });
    expect(quiet).toEqual({ to: 'live', missing: [], warnings: ['No paper bot has closed a trade yet'] });
  });

  it('asks 7 days and a closed trade of a live bot before publishing', () => {
    expect(nextStep('live', { ...READY, live: { days: 0, trades: 0 } })?.missing).toHaveLength(2);
    expect(nextStep('live', { ...READY, live: { days: 30, trades: 0 } })?.missing).toEqual([
      'A live bot must close at least one trade',
    ]);
  });

  it('never takes a paper-only strategy past paper', () => {
    const paperOnly = { ...READY, paperOnly: true };
    expect(nextStep('backtest', paperOnly)?.missing).toEqual([]);
    expect(nextStep('paper', paperOnly)?.missing).toHaveLength(1);
    expect(nextStep('live', paperOnly)?.missing).toHaveLength(1);
  });

  it('stops a version whose definition changed since paper', () => {
    const changed = { ...READY, changed: true };
    expect(nextStep('paper', changed)?.missing).toEqual([CHANGED_TEXT]);
    expect(nextStep('live', changed)?.missing).toEqual([CHANGED_TEXT]);
  });
});

describe('who may start a bot, and how', () => {
  const context = (over: Partial<StartContext>): StartContext => ({
    stage: 'paper',
    paperOnly: false,
    changed: false,
    operator: true,
    ...over,
  });

  it('opens a mode at each stage for the operator, and both to everyone once published', () => {
    const modes = (operator: boolean) => STRATEGY_STAGES.map((stage) => startModes(context({ stage, operator })));
    expect(modes(true)).toEqual([[], [], ['paper'], ['paper', 'live'], ['paper', 'live'], []]);
    expect(modes(false)).toEqual([[], [], [], [], ['paper', 'live'], []]);
  });

  it('keeps a paper-only strategy out of live at any stage', () => {
    for (const stage of STRATEGY_STAGES) {
      expect(startModes(context({ stage, paperOnly: true }))).not.toContain('live');
    }
    expect(startRefusal(context({ paperOnly: true }), 'live')).toContain('only in paper');
  });

  it('starts nothing with a definition that changed since paper', () => {
    expect(startRefusal(context({ changed: true }), 'paper')).toBe(CHANGED_TEXT);
  });
});

describe('the definition a version was tried with', () => {
  const { definition } = catalogStrategy('breakout', 1);
  const saved = (): Record<string, unknown> => JSON.parse(JSON.stringify(definition)) as Record<string, unknown>;

  it('is the same after a trip through JSON, whatever the order of its keys', () => {
    expect(sameDefinition(saved(), definition)).toBe(true);
    expect(sameDefinition(Object.fromEntries(Object.entries(saved()).toReversed()), definition)).toBe(true);
  });

  it('is another one when any value differs, or when it cannot be read', () => {
    expect(sameDefinition({ ...saved(), leverage: 2 }, definition)).toBe(false);
    expect(sameDefinition({ ...saved(), phases: ['bull'] }, definition)).toBe(false);
    expect(sameDefinition({ id: 'breakout' }, definition)).toBe(false);
    expect(sameDefinition(null, definition)).toBe(false);
  });
});
