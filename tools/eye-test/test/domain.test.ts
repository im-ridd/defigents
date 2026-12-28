import assert from 'node:assert/strict';
import { test } from 'node:test';
import { aggregate, allTimeframes, BASE, DAY, HOUR } from '../src/domain/candles.ts';
import { candidates, drawQuestions, parseDeck, span, type DeckDefinition } from '../src/domain/deck.ts';
import { atr, average, rsi } from '../src/domain/indicators.ts';
import { findMoments, type MomentRule } from '../src/domain/moments.ts';
import { seededRandom } from '../src/domain/random.ts';
import { follow, planProblem, resultInRisks, type Plan } from '../src/domain/trade.ts';
import { checks, shareWorseThan, summarize } from '../src/domain/verdict.ts';
import { candlesFrom, randomWalk, START } from './support.ts';

const horizon = { fillHours: 1, holdHours: 2 };
const costs = { market: 0.001, limit: 0.0002 };
const long: Plan = { side: 'long', limit: null, stop: 95, target: 110 };
const near = (actual: number | undefined, expected: number): void => {
  assert.ok(Math.abs((actual ?? Number.NaN) - expected) < 1e-9, `${String(actual)} is not ${expected}`);
};

void test('longer candles keep the extremes, and the last may be forming', () => {
  const hours = aggregate(candlesFrom(Array.from({ length: 13 }, (_, i) => 100 + (i === 5 ? 9 : i))), '1h');
  assert.equal(hours.length, 2);
  assert.deepEqual(hours[0], { t: START, o: 100, h: 111, l: 100, c: 111, v: 12 });
  assert.equal(hours[1]?.v, 1);
});

void test('indicators on values worked out by hand', () => {
  assert.deepEqual(average([1, 2, 3, 4], 2), [null, 1.5, 2.5, 3.5]);
  // Length 2: moves +1, -1, +2. First averages 0.5 and 0.5, then (0.5+2)/2 and 0.25.
  const line = rsi([10, 11, 10, 12], 2);
  assert.deepEqual(line.slice(0, 2), [null, null]);
  near(line[2] ?? undefined, 50);
  near(line[3] ?? undefined, (100 * 1.25) / 1.5);
  near(atr(candlesFrom([101, 103, 102]), 2).at(-1) ?? undefined, 1.25);
});

void test('a target pays its distance less a market and a limit cost', () => {
  const trade = follow(long, 100, candlesFrom([100, 104, 111]), horizon, costs);
  assert.equal(trade?.reason, 'target');
  near(trade.gross, 0.1);
  near(trade.cost, 0.0012);
  near(resultInRisks(trade), (0.1 - 0.0012) / 0.05);
  near(resultInRisks(trade, 0), 2);
});

void test('a short is the mirror of a long', () => {
  const trade = follow(
    { side: 'short', limit: null, stop: 105, target: 90 },
    100,
    candlesFrom([100, 95, 89]),
    horizon,
    costs,
  );
  assert.equal(trade?.reason, 'target');
  near(trade.gross, 0.1);
});

void test('stop and target in the same candle: the stop wins', () => {
  const candle = { t: START, o: 100, h: 120, l: 90, c: 118, v: 1 };
  const trade = follow(long, 100, [candle], horizon, costs);
  assert.equal(trade?.reason, 'stop');
  near(resultInRisks(trade, 0), -1);
});

void test('a price that jumps the stop costs more than planned', () => {
  const calm = { t: START, o: 100, h: 101, l: 99, c: 100, v: 1 };
  const trade = follow(long, 100, [calm, { ...calm, t: START + BASE, o: 80, h: 81, l: 79, c: 80 }], horizon, costs);
  near(trade ? resultInRisks(trade, 0) : undefined, -4);
});

void test('time runs out at the close of the last candle allowed', () => {
  const trade = follow(long, 100, candlesFrom(Array.from({ length: 60 }, () => 101)), horizon, costs);
  assert.equal(trade?.reason, 'time');
  assert.equal(trade.exitTime, START + 2 * HOUR);
});

void test('a limit order needs the price to go through it, within its time', () => {
  const plan: Plan = { side: 'long', limit: 98, stop: 95, target: 101 };
  assert.equal(follow(plan, 100, candlesFrom([99, 98, 99]), horizon, costs), null);
  const filled = follow(plan, 100, candlesFrom([99, 97.9, 102]), horizon, costs);
  assert.equal(filled?.reason, 'target');
  near(filled.cost, 0.0004);
  const late = [...Array.from({ length: 13 }, () => 99), 97];
  assert.equal(follow(plan, 100, candlesFrom(late), horizon, costs), null);
});

void test('the target is not given in the candle that fills a limit order', () => {
  const plan: Plan = { side: 'long', limit: 98, stop: 95, target: 99 };
  const trade = follow(plan, 100, [{ t: START, o: 100, h: 100, l: 97, c: 98, v: 1 }], horizon, costs);
  assert.equal(trade?.reason, 'time');
});

void test('impossible plans are refused', () => {
  assert.equal(planProblem(long, 100), null);
  assert.match(planProblem({ ...long, stop: 101 }, 100) ?? '', /stop/);
  assert.match(planProblem({ ...long, target: 99 }, 100) ?? '', /target/);
  assert.match(planProblem({ ...long, limit: 101 }, 100) ?? '', /better side/);
  assert.match(planProblem({ ...long, stop: 99.99 }, 100) ?? '', /too close/);
  assert.match(planProblem({ ...long, stop: Number.NaN }, 100) ?? '', /positive/);
});

void test('the average is compared with its own uncertainty', () => {
  const x = summarize([1, -1, 2, 2]);
  assert.deepEqual([x.count, x.won, x.mean, x.total], [4, 3, 1, 4]);
  near(x.t ?? undefined, 1 / Math.sqrt(2) / Math.sqrt(1 / 4));
  assert.equal(summarize([]).t, null);
});

void test('chance does worse than someone who always knows, and not worse than someone who guesses', () => {
  const size = 40;
  const knows = Array.from({ length: size }, (_, plan) =>
    Array.from({ length: size }, (_, question) => (plan === question ? 1 : -1)),
  );
  assert.equal(shareWorseThan(1, knows, seededRandom(1)), 1);
  const random = seededRandom(3);
  const guess = Array.from({ length: size }, () => Array.from({ length: size }, () => (random() < 0.5 ? 1 : -1)));
  const actual = summarize(guess.map((row, i) => row[i] ?? 0)).mean;
  const share = shareWorseThan(actual, guess, seededRandom(2)) ?? -1;
  assert.ok(share > 0.02 && share < 0.98, String(share));
});

void test('one lucky trade does not pass the conditions', () => {
  const net = [...Array.from({ length: 99 }, () => -0.01), 100];
  const passed = checks({ net, doubleCosts: net, betterThanChance: 0.99 }).map((x) => x.passed);
  assert.deepEqual(passed, [true, false, true, true, false]);
});

const rules: MomentRule[] = [
  { kind: 'any', timeframe: '15m' },
  { kind: 'stretched-rsi', timeframe: '15m', below: 30 },
  { kind: 'sharp-move', timeframe: '15m', times: 2 },
  { kind: 'breakout', timeframe: '1h', candles: 24 },
];

void test('moments are found without looking at what comes after', () => {
  const base = randomWalk(60);
  const cut = START + 50 * DAY;
  for (const rule of rules) {
    const all = findMoments(allTimeframes(base), rule).filter((t) => t <= cut);
    const early = findMoments(allTimeframes(base.filter((x) => x.t < cut)), rule);
    assert.ok(all.length > 0, rule.kind);
    assert.deepEqual(early, all, rule.kind);
  }
});

const deck: DeckDefinition = {
  id: 'test',
  title: 'Test',
  question: 'Is there a trade?',
  practice: false,
  seed: 5,
  questions: 12,
  moments: rules.map((rule) => ({ share: 1, rule })),
  waitHours: 6,
  fillHours: 6,
  holdHours: 12,
  robot: 'against-move',
  reasons: ['RSI'],
};

void test('questions never overlap and the same seed draws the same ones', () => {
  const base = randomWalk(200);
  const bySeries = new Map([['X', candidates(deck, allTimeframes(base), { from: START, to: Infinity })]]);
  const drawn = drawQuestions(deck, bySeries);
  const times = drawn.map((x) => x.at).toSorted((a, b) => a - b);
  assert.equal(times.length, 12);
  times.slice(1).forEach((t, i) => {
    assert.ok(t - (times[i] ?? 0) >= span(deck));
  });
  assert.ok((times[0] ?? 0) >= START + 100 * DAY);
  assert.deepEqual(drawQuestions(deck, bySeries), drawn);
  assert.throws(() => drawQuestions({ ...deck, questions: 5000 }, bySeries), /fit without overlapping/);
});

void test('a deck with a mistake is refused', () => {
  assert.equal(parseDeck(deck), deck);
  for (const wrong of [
    null,
    { ...deck, id: '../x' },
    { ...deck, questions: 0 },
    { ...deck, moments: [{ share: 1, rule: { kind: 'breakout', timeframe: '1h' } }] },
    { ...deck, moments: [{ share: 1, rule: { kind: 'x', timeframe: '1h' } }] },
  ]) {
    assert.throws(() => parseDeck(wrong), /not valid/);
  }
});
