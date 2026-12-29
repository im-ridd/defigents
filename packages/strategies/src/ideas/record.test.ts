import { describe, expect, it } from 'vitest';
import { decideBy, hasMovedAway } from './decision.ts';
import { ideaRecord, type EndedIdea } from './record.ts';

const HOUR = 3_600_000;
const many = (count: number, choice: EndedIdea['choice'], win: number): EndedIdea[] =>
  // Two out of five won.
  Array.from({ length: count }, (_, i) => ({ signal: 'range-break', choice, result: i % 5 < 2 ? win : -1 }));

describe('the record of the ideas', () => {
  it('keeps apart what was taken, passed and not answered', () => {
    const record = ideaRecord([
      { signal: 'range-break', choice: 'take', result: 1.5 },
      { signal: 'range-break', choice: 'pass', result: -1 },
      { signal: 'breakout', choice: null, result: 2 },
      { signal: 'breakout', choice: 'take', result: -0.5 },
    ]);
    expect(record.taken).toEqual({ count: 2, won: 1, average: 0.5 });
    expect(record.passed).toEqual({ count: 1, won: 0, average: -1 });
    expect(record.unanswered).toEqual({ count: 1, won: 1, average: 2 });
    expect(record.signals.map((s) => [s.signal, s.count, s.average])).toEqual([
      ['range-break', 2, 0.25],
      ['breakout', 2, 0.75],
      ['nearest-level', 0, null],
    ]);
  });

  it('gives no verdict before 200 ideas, 60 taken and 60 passed', () => {
    const verdict = (taken: number, passed: number, unanswered: number) =>
      ideaRecord([...many(taken, 'take', 5), ...many(passed, 'pass', 1), ...many(unanswered, null, 1)]).verdict;
    expect(verdict(100, 99, 0)).toBe('waiting');
    expect(verdict(59, 141, 0)).toBe('waiting');
    expect(verdict(60, 60, 79)).toBe('waiting');
    expect(verdict(60, 60, 80)).toBe('better');
  });

  it('says there is no difference unless the taken ones did clearly better', () => {
    const verdict = (taken: number, passed: number) =>
      ideaRecord([...many(100, 'take', taken), ...many(100, 'pass', passed)]).verdict;
    expect(verdict(1.6, 1.5)).toBe('no-difference');
    expect(verdict(1.5, 5)).toBe('no-difference');
    expect(verdict(5, 1.5)).toBe('better');
  });

  it('drops a signal at a loss after 100 ideas', () => {
    const dropped = (ideas: EndedIdea[]) => ideaRecord(ideas).signals[0]?.toDrop;
    expect(dropped(many(99, null, 1))).toBe(false);
    expect(dropped(many(100, null, 1))).toBe(true);
    expect(dropped(many(100, null, 2))).toBe(false);
  });
});

describe('the time to choose', () => {
  it('is one candle of the signal', () => {
    expect([decideBy('range-break', 0), decideBy('breakout', 0)]).toEqual([4 * HOUR, HOUR]);
  });

  it('is over when the price is half way to the stop, or as far the other way', () => {
    const plan = { entry: 100, stop: 96 };
    expect([98.1, 101.9].map((p) => hasMovedAway(plan, p))).toEqual([false, false]);
    expect([97.9, 102.1].map((p) => hasMovedAway(plan, p))).toEqual([true, true]);
  });
});
