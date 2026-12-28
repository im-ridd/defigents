import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { DAY, HOUR, parseDeck, span, type MomentRule } from '../../../packages/eye-test/src/index.ts';
import { randomWalk, START } from '../../../packages/eye-test/src/testing.ts';
import { CandleStore } from '../src/candle-store.ts';
import { DeckFiles } from '../src/deck-files.ts';
import { allTimeframes, candidates, drawQuestions } from '../src/drawing.ts';
import { findMoments } from '../src/moments.ts';
import { DECK_DEFINITIONS } from '../src/paths.ts';
import { parseNpy } from '../src/research-files.ts';

const temporaryFolder = (): string => mkdtempSync(join(tmpdir(), 'eye-test-'));

const rules: MomentRule[] = [
  { kind: 'any', timeframe: '15m' },
  { kind: 'stretched-rsi', timeframe: '15m', below: 30 },
  { kind: 'sharp-move', timeframe: '15m', times: 2 },
  { kind: 'breakout', timeframe: '1h', candles: 24 },
];
const deck = parseDeck({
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
});

void test('moments are found without looking at what comes after', () => {
  const base = randomWalk(60);
  const cut = START + 50 * DAY;
  for (const rule of rules) {
    const all = findMoments(allTimeframes(base), rule).filter((t) => t <= cut);
    const early = findMoments(allTimeframes(base.filter((x) => x.time < cut)), rule);
    assert.ok(all.length > 0, rule.kind);
    assert.deepEqual(early, all, rule.kind);
  }
});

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
  assert.throws(() => drawQuestions({ ...deck, questions: 500 }, bySeries), /fit without overlapping/);
});

void test('the decks in git are valid, and one that changes has to be drawn again', () => {
  const files = new DeckFiles(DECK_DEFINITIONS, temporaryFolder());
  const [first] = files.definitions();
  assert.ok(first);
  assert.throws(() => files.questions(first), /new or has changed/);
  files.save(first, [{ series: 'X', at: START, rule: 'any' }]);
  assert.equal(files.questions(first).length, 1);
  assert.throws(() => files.questions({ ...first, holdHours: 5 }), /new or has changed/);
});

void test('candles are read back by time', () => {
  const store = new CandleStore(temporaryFolder());
  const base = randomWalk(2);
  store.write('A', base);
  assert.deepEqual(store.read('A'), base);
  assert.deepEqual(store.read('A', START + HOUR, START + 2 * HOUR), base.slice(12, 24));
  assert.deepEqual(store.read('A', START + 9 * DAY), []);
});

void test('a numpy table is read, another file is refused', () => {
  const header = "{'descr': '<f8', 'fortran_order': False, 'shape': (2, 3), }".padEnd(117) + '\n';
  const head = Buffer.concat([
    Buffer.from([0x93]),
    Buffer.from('NUMPY'),
    Buffer.from([1, 0, 118, 0]),
    Buffer.from(header),
  ]);
  const table = parseNpy(Buffer.concat([head, Buffer.from(new Float64Array([1, 2, 3, 4, 5, 6]).buffer)]));
  assert.deepEqual([table.width, ...table.rows], [3, 1, 2, 3, 4, 5, 6]);
  assert.throws(() => parseNpy(Buffer.from('nothing like it')), /numpy/);
});
