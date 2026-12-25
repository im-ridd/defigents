import { describe, expect, it } from 'vitest';
import { labSummary, moneyResult, roughTime, statusText, trialsOf, type Trial } from './trials.ts';

const NOW = Date.parse('2026-12-26T12:00:00.000Z');
const at = (day: string): number => Date.parse(`${day}T12:00:00.000Z`);

const TRIAL: Trial = {
  key: 'a',
  href: '/a',
  group: 'funding',
  name: 'A',
  guide: { what: '', how: '', example: null },
  setup: 'Paper',
  realFunds: false,
  verdict: { label: 'Too early', tone: 'neutral' },
  result: null,
  goals: [{ label: 'days', done: 3, of: 28 }],
  needsYou: null,
  answerAt: at('2027-01-20'),
  next: null,
  question: '',
  soFar: '',
  missing: '',
  decision: '',
  finished: false,
};
const trial = (name: string, change: Partial<Trial> = {}): Trial => ({ ...TRIAL, key: name, name, ...change });
const names = (trials: readonly Trial[]): string[] => trials.map((t) => t.name);

describe('the trials of the Lab', () => {
  it('say what they wait for', () => {
    expect(statusText(TRIAL)).toBe('Answer around Jan 20');
    expect(statusText(trial('b', { needsYou: 'Start a bot' }))).toBe('Start a bot');
    expect(statusText(trial('b', { answerAt: null }))).toBe('3 of 28 days to decide');
    expect(statusText(trial('b', { answerAt: null, goals: [] }))).toBeNull();
  });

  it('are listed by section: what needs the operator, then the soonest answer', () => {
    const all = [
      trial('unknown', { answerAt: null }),
      trial('late', { answerAt: at('2027-06-28') }),
      trial('soon'),
      trial('ready', { answerAt: null, needsYou: 'Ready to decide' }),
      trial('over', { finished: true }),
      trial('points', { group: 'points' }),
    ];
    expect(names(trialsOf(all, 'funding'))).toEqual(['ready', 'soon', 'late', 'unknown']);
    expect(names(trialsOf(all, 'points'))).toEqual(['points']);
    expect(trialsOf(all, 'trading')).toEqual([]);
  });

  it('are summed up: how many run, what needs the operator, what comes next', () => {
    const summary = labSummary(
      [
        trial('late', { next: { at: at('2027-01-01'), what: 'starts its next round' } }),
        trial('coins', { answerAt: at('2027-06-28'), next: { at: at('2026-12-28'), what: 'changes its coins' } }),
        // Its data is late: that moment passed.
        trial('stuck', { answerAt: at('2027-01-05'), next: { at: at('2026-12-25'), what: 'changes its coins' } }),
        trial('idle', { goals: [], answerAt: null, needsYou: 'Start a bot' }),
        trial('live', { realFunds: true }),
        trial('over', { finished: true, answerAt: at('2026-12-27') }),
      ],
      NOW,
    );
    expect(summary).toMatchObject({
      running: 4,
      realFunds: 1,
      next: { at: at('2026-12-28'), text: 'coins changes its coins' },
      answer: { at: at('2027-01-05'), name: 'stuck' },
    });
    expect(names(summary.needsYou)).toEqual(['idle']);
    expect(labSummary([], NOW)).toEqual({ running: 0, realFunds: 0, needsYou: [], next: null, answer: null });
  });

  it('write amounts and times in few words', () => {
    expect(moneyResult(0, 1000)).toEqual({ value: 0, text: '$0.00', note: '0% of $1,000' });
    expect([roughTime(0.2), roughTime(20), roughTime(213)]).toEqual(['about 1 day', 'about 3 weeks', 'about 7 months']);
  });
});
