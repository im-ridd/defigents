import { describe, expect, it } from 'vitest';
import { aggregate, BASE, DAY, HOUR, MINUTE, TIMEFRAME_NAMES } from './bars.ts';
import { lineOf } from './charts.ts';
import { parseDeck } from './deck.ts';
import type { Plan } from './plan.ts';
import { progressOf, waitProblem, type EyeAnswer, type EyeEntry } from './progress.ts';
import { ask, settle, situationOf } from './question-view.ts';
import { parseBars } from './question.ts';
import { answered, buildResults } from './results.ts';
import { deckWith, questionAt, randomWalk, START } from './testing.ts';

const deck = deckWith();
const base = randomWalk(60);
/** 07:25: no longer candle starts here. */
const AT = START + 40 * DAY + 7 * HOUR + 25 * MINUTE;
const question = questionAt(base, 0, AT);

const buy = (at: { price: number; range: number }, number = 0): EyeAnswer => {
  const plan: Plan = { side: 'long', limit: null, stop: at.price - at.range, target: at.price + at.range };
  return { question: number, plan, reasons: ['RSI'], note: '', levels: [99] };
};
const pass: EyeAnswer = { question: 0, plan: null, reasons: [], note: '', levels: [] };

describe('a question of the eye test', () => {
  it('shows the past only, and neither the coin nor the date', () => {
    const now = ask(question, 0);
    for (const chart of Object.values(now.charts)) {
      expect(chart.minutes.length).toBeGreaterThan(20);
      expect(chart.minutes.every((x) => x < 0)).toBe(true);
      expect(chart.close.at(-1)).toBeCloseTo(100, 9);
    }
    const text = JSON.stringify(now);
    expect(text).not.toMatch(/SECRET|2022-/);
    // No instant either: they are the only whole numbers this long.
    expect(text).not.toMatch(/[^.\d]\d{9,}/);
  });

  it('draws after a wait the same candles as from the whole history', () => {
    const waited = 95;
    const now = AT + waited * MINUTE;
    const { charts } = ask(question, waited);
    const scale = situationOf(question, waited).scale;
    for (const name of TIMEFRAME_NAMES) {
      const real = aggregate(
        base.filter((x) => x.time < now),
        name,
      );
      const shown = charts[name];
      const last = real.slice(-shown.close.length);
      expect(shown.minutes, name).toEqual(last.map((x) => (x.time - now) / MINUTE));
      last.forEach((x, i) => {
        for (const part of ['open', 'high', 'low', 'close'] as const) {
          expect(Math.abs((shown[part][i] ?? 0) / (x[part] * scale) - 1), name).toBeLessThan(1e-5);
        }
      });
      const rsi = lineOf({ type: 'rsi' }, real).at(-1) ?? 0;
      expect(shown.rsi.at(-1), name).toBeCloseTo(rsi, 2);
    }
  });

  it('settles a trade, with what happened next on the charts', () => {
    const outcome = settle(deck, question, 0, buy(ask(question, 0)));
    expect(outcome.status).toBe('closed');
    const { minutes } = outcome.charts['5m'];
    expect(minutes.at(-1)).toBeGreaterThanOrEqual(4 * 60 - 5);
    expect(minutes).toContain(-5);
    expect(settle(deck, question, 0, pass)).toMatchObject({ status: 'passed', trade: null });
  });

  it('refuses an order without a reason, with a made up one, or impossible', () => {
    const answer = buy(ask(question, 0));
    expect(() => settle(deck, question, 0, { ...answer, reasons: [] })).toThrow(/reason/);
    expect(() => settle(deck, question, 0, { ...answer, reasons: ['Moon'] })).toThrow(/Unknown reason/);
    const plan: Plan = { side: 'long', limit: null, stop: 101, target: 102 };
    expect(() => settle(deck, question, 0, { ...answer, plan })).toThrow(/stop/);
  });

  it('refuses damaged candles and wrong decks', () => {
    expect(() => parseBars({ past: {}, future: [] }, AT)).toThrow(/missing or damaged/);
    for (const wrong of [
      null,
      { ...deck, id: '../x' },
      { ...deck, questions: 0 },
      { ...deck, moments: [{ share: 1, rule: { kind: 'breakout', timeframe: '1h' } }] },
      { ...deck, moments: [{ share: 1, rule: { kind: 'x', timeframe: '1h' } }] },
    ]) {
      expect(() => parseDeck(wrong)).toThrow(/not valid/);
    }
  });
});

describe('the way through a deck', () => {
  it('is rebuilt from what the person did', () => {
    const entries: EyeEntry[] = [
      { kind: 'wait', question: 0, minutes: 15 },
      { kind: 'wait', question: 0, minutes: 60 },
      { kind: 'answer', ...pass },
      { kind: 'wait', question: 1, minutes: 5 },
    ];
    const progress = progressOf(entries);
    expect(progress).toMatchObject({ next: 1, waitedMinutes: 5 });
    expect(progress.answers[0]?.waitedMinutes).toBe(75);
  });

  it('has a limit to waiting', () => {
    expect(waitProblem(deck, 60, 60)).toBeNull();
    for (const minutes of [65, -5, 0, 7]) expect(waitProblem(deck, 60, minutes)).toMatch(/2 hours at most/);
  });

  it('keeps the secret in the results until the last question', () => {
    const questions = [0, 1, 2, 3].map((i) => questionAt(base, i, AT + i * DAY));
    const risks: number[] = [];
    const answers = questions.map((x, i) => {
      const answer = i === 1 ? { ...pass, question: i } : buy(ask(x, 0), i);
      const { trade } = settle(deck, x, 0, answer);
      if (trade) risks.push(trade.risks);
      return answered(x, answer, 0);
    });
    const early = buildResults(deck, answers.slice(0, 3));
    expect(early).toMatchObject({ passed: null, reveal: [], passes: 1 });
    expect(early.robot.count).toBe(3);
    expect(JSON.stringify(early)).not.toMatch(/SECRET|2022-/);

    const late = buildResults(deck, answers);
    expect(late.passed).toBe(false);
    expect(late.reveal[0]).toMatchObject({ coin: 'SECRET', at: new Date(AT).toISOString() });
    // The same figures shown after each answer.
    expect(late.net.total).toBeCloseTo(
      risks.reduce((a, b) => a + b, 0),
      9,
    );
    expect(buildResults(deckWith({ practice: true }), answers).passed).toBeNull();
  });

  it('keeps candles five minutes apart from the start on', () => {
    expect(question.bars.future[0]?.time).toBe(AT);
    expect((question.bars.future[1]?.time ?? 0) - AT).toBe(BASE);
  });
});
