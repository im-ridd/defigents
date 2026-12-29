import type { TradeIdeaDetail, TradeIdeaView } from '@defigents/api-contract';
import { describe, expect, it } from 'vitest';
import {
  choiceText,
  fromEntry,
  ideaHref,
  ideaLevels,
  ideaMarks,
  sizeForTen,
  splitIdeas,
  timeLeft,
  verdictText,
  waitsForYou,
} from './trade-ideas.ts';

const H4 = 4 * 3_600_000;
const AT = Date.parse('2027-01-11T04:00:00Z');
const iso = (time: number): string => new Date(time).toISOString();

const idea: TradeIdeaView = {
  id: '7d1f3a52-5c39-4a0e-9d9d-0f2f0a4f4a11',
  signal: 'Out of a sideways range',
  headline: 'ETH broke out of its range',
  coin: 'ETH',
  side: 'short',
  at: iso(AT),
  entry: '3000',
  stop: '3120',
  target: '2820',
  until: null,
  decideBy: iso(AT + H4),
  choice: null,
  end: null,
};
const candle = (start: number) => ({ ts: iso(start), open: '1', high: '1', low: '1', close: '1' });
const detail: Pick<TradeIdeaDetail, 'idea' | 'range' | 'stopNow' | 'candles'> = {
  idea,
  range: { top: 3200, bottom: 3010 },
  stopNow: '3120',
  candles: [-2, -1, 0, 1, 2].map((i) => candle(AT + i * H4)),
};

describe('trade ideas', () => {
  it('wait for a choice while there is time', () => {
    expect(waitsForYou(idea, AT + H4 - 1)).toBe(true);
    expect(waitsForYou(idea, AT + H4)).toBe(false);
    expect(waitsForYou({ ...idea, choice: 'pass' }, AT)).toBe(false);
    const passed = { ...idea, choice: 'pass' } as const;
    expect(splitIdeas([idea, passed], AT)).toEqual({ waiting: [idea], followed: [passed] });
    expect([choiceText(idea), choiceText({ choice: 'take' })]).toEqual(['Not answered', 'You would take it']);
  });

  it('say how much time is left', () => {
    const left = (minutes: number) => timeLeft(iso(AT + minutes * 60_000), AT);
    expect([left(200), left(180), left(45), left(0.2)]).toEqual(['3 h 20 min', '3 h', '45 min', '1 min']);
  });

  it('measure the plan from the entry', () => {
    expect([fromEntry('3120', '3000'), fromEntry('2820', '3000')]).toEqual(['+4%', '−6%']);
    expect(sizeForTen(idea)).toBeCloseTo(250, 8);
    expect(ideaHref(idea.id)).toBe(`/agents/lab/ideas?id=${idea.id}`);
  });

  it('draw the range and the plan, and mark the candles it came and ended in', () => {
    expect(ideaLevels(detail).map((l) => [l.kind, l.price])).toEqual([
      ['range', 3200],
      ['range', 3010],
      ['entry-short', 3000],
      ['stop', 3120],
      ['take-profit', 2820],
    ]);
    expect(ideaMarks(detail)).toEqual([{ index: 1, price: 3000, kind: 'short' }]);
    const end = { ending: 'target', at: iso(AT + 2 * H4), price: '2820', result: 1.4 } as const;
    expect(ideaMarks({ ...detail, idea: { ...idea, end } })[1]).toEqual({ index: 3, price: 2820, kind: 'close' });
    // The chart may start after the idea.
    expect(ideaMarks({ ...detail, candles: detail.candles.slice(2) })).toEqual([]);
  });

  it('say how far the verdict is, then what it is', () => {
    const group = (count: number) => ({ count, won: 0, average: null });
    const record = {
      all: group(12),
      taken: group(3),
      passed: group(4),
      unanswered: group(5),
      verdict: 'waiting',
      needs: { ended: 200, each: 60 },
    } as const;
    expect(verdictText(record)).toContain(
      'after 200 ideas, with 60 taken and 60 passed. Now: 12 ended, 3 taken, 4 passed',
    );
    expect(verdictText({ ...record, verdict: 'better' })).toContain('adds something');
    expect(verdictText({ ...record, verdict: 'no-difference' })).toContain('did not do clearly better');
  });
});
