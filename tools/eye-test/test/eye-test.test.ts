import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import type { AnswerRequest, OutcomeView, QuestionView } from '../src/app/contract.ts';
import { EyeTest } from '../src/app/eye-test.ts';
import { AnswerLog } from '../src/data/answer-log.ts';
import { CandleStore } from '../src/data/candle-store.ts';
import { DeckStore } from '../src/data/deck-store.ts';
import { folders } from '../src/data/paths.ts';
import { parseNpy } from '../src/data/research-files.ts';
import { allTimeframes, DAY, HOUR } from '../src/domain/candles.ts';
import { candidates, drawQuestions, type DeckDefinition } from '../src/domain/deck.ts';
import { createEyeTestServer } from '../src/server.ts';
import { randomWalk, START, temporaryFolder } from './support.ts';

const definition: DeckDefinition = {
  id: 'mini',
  title: 'Mini',
  question: 'Is there a trade?',
  practice: false,
  seed: 3,
  questions: 4,
  moments: [{ share: 1, rule: { kind: 'any', timeframe: '5m' } }],
  waitHours: 2,
  fillHours: 2,
  holdHours: 4,
  robot: 'against-move',
  reasons: ['RSI'],
};

function setup(): { eye: EyeTest; root: string; reopen: () => EyeTest } {
  const root = temporaryFolder();
  const definitions = join(root, 'definitions');
  mkdirSync(definitions);
  writeFileSync(join(definitions, 'mini.json'), JSON.stringify(definition));
  const { candles, decks, answers } = folders(root);
  const candleStore = new CandleStore(candles);
  const base = randomWalk(130);
  candleStore.write('SECRET-2022', base);
  candleStore.writeIndex([
    { id: 'SECRET-2022', coin: 'SECRET', from: START, to: START + 400 * DAY, marketCost: 0.0005 },
  ]);
  const deckStore = new DeckStore(definitions, decks);
  const found = candidates(definition, allTimeframes(base), { from: START, to: Infinity });
  deckStore.save(definition, drawQuestions(definition, new Map([['SECRET-2022', found]])));
  const reopen = (): EyeTest =>
    new EyeTest(new CandleStore(candles), new DeckStore(definitions, decks), new AnswerLog(answers));
  return { eye: reopen(), root, reopen };
}

function question(eye: EyeTest): QuestionView {
  const now = eye.current('mini');
  assert.ok(!now.finished);
  return now;
}

const pass = (number: number): AnswerRequest => ({ question: number, plan: null, reasons: [], note: '', levels: [] });
const buy = (now: QuestionView): AnswerRequest => ({
  question: now.number,
  plan: { side: 'long', limit: null, stop: now.price - now.range, target: now.price + now.range },
  reasons: ['RSI'],
  note: '',
  levels: [99],
});

void test('a question shows the past only, and neither the coin nor the date', () => {
  const now = question(setup().eye);
  for (const [name, chart] of Object.entries(now.charts)) {
    assert.ok(chart.minutes.length > 20, name);
    assert.ok(
      chart.minutes.every((x) => x < 0),
      name,
    );
    assert.ok(Math.abs((chart.close.at(-1) ?? 0) - 100) < 1e-9, name);
  }
  const text = JSON.stringify(now);
  assert.doesNotMatch(text, /SECRET|2022-|"at"|"rule"|"series"/);
  // No instant either: they are the only whole numbers this long.
  assert.doesNotMatch(text, /[^.\d]\d{9,}/);
});

void test('waiting moves the present on, is remembered, and has a limit', () => {
  const { eye, reopen } = setup();
  const first = question(eye);
  eye.wait('mini', 0, 60);
  const later = question(reopen());
  assert.equal(later.waitedMinutes, 60);
  assert.equal(later.waitLeftMinutes, 60);
  // The candles seen before are the same, an hour further back.
  assert.equal(later.charts['5m'].close.at(-13)?.toFixed(6), first.charts['5m'].close.at(-1)?.toFixed(6));
  assert.throws(() => eye.wait('mini', 0, 65), /2 hours at most/);
  assert.throws(() => eye.wait('mini', 0, -5), /at most/);
});

void test('an answer counts once, needs a reason, and then shows what happened', () => {
  const { eye, reopen } = setup();
  const now = question(eye);
  assert.throws(() => eye.answer('mini', { ...buy(now), reasons: [] }), /reason/);
  assert.throws(
    () => eye.answer('mini', { ...buy(now), plan: { side: 'long', limit: null, stop: 101, target: 102 } }),
    /stop/,
  );
  const outcome = eye.answer('mini', buy(now));
  assert.equal(outcome.status, 'closed');
  const minutes = outcome.charts['5m'].minutes;
  assert.ok((minutes.at(-1) ?? 0) >= 4 * 60 - 5);
  assert.ok(minutes.includes(-5));
  assert.throws(() => eye.answer('mini', buy(now)), /already been answered/);
  assert.equal(question(reopen()).number, 1);
});

void test('results keep the secret until the last question', () => {
  const { eye } = setup();
  const risks: number[] = [];
  for (let i = 0; i < 3; i++) {
    const outcome: OutcomeView = eye.answer('mini', i === 1 ? pass(i) : buy(question(eye)));
    if (outcome.trade) risks.push(outcome.trade.risks);
  }
  const early = eye.results('mini');
  assert.equal(early.passed, null);
  assert.deepEqual(early.reveal, []);
  assert.doesNotMatch(JSON.stringify(early), /SECRET|2022-/);
  assert.equal(early.passes, 1);
  // The same figures shown after each answer.
  assert.ok(Math.abs(early.net.total - risks.reduce((a, b) => a + b, 0)) < 1e-9);
  assert.equal(early.robot.summary.count, 3);
  eye.answer('mini', pass(3));
  const late = eye.results('mini');
  assert.equal(late.passed, false);
  assert.equal(late.reveal[0]?.coin, 'SECRET');
  assert.ok(eye.current('mini').finished);
});

void test('a deck changed after it was built is not used', () => {
  const { eye, root } = setup();
  writeFileSync(join(root, 'definitions', 'mini.json'), JSON.stringify({ ...definition, holdHours: 5 }));
  assert.throws(() => eye.current('mini'), /has changed/);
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

const server = createEyeTestServer(setup().eye);
let url = '';
before(async () => {
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => {
  server.close();
  server.closeAllConnections();
});

const post = (path: string, body: unknown, origin = url): Promise<Response> =>
  fetch(url + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin },
    body: JSON.stringify(body),
  });

void test('the server gives the page, its scripts and nothing else', async () => {
  assert.match(await (await fetch(url)).text(), /Eye test/);
  const script = await fetch(`${url}/web/main.ts`);
  assert.match(script.headers.get('content-type') ?? '', /javascript/);
  assert.doesNotMatch(await script.text(), /import type/);
  for (const path of [
    '/data/answers/mini.jsonl',
    '/src/server.ts',
    '/web/..%2fpackage.json',
    '/package.json',
    '/api/decks/mini/nothing',
  ]) {
    assert.equal((await fetch(url + path)).status, 404, path);
  }
});

void test('answers come only from this page and only complete', async () => {
  assert.equal((await post('/api/decks/mini/answer', pass(0), 'https://example.com')).status, 403);
  assert.equal((await post('/api/decks/mini/answer', { question: 0 })).status, 400);
  assert.equal((await post('/api/decks/mini/answer', pass(0))).status, 200);
  assert.equal((await post('/api/decks/mini/answer', pass(0))).status, 400);
  assert.equal((await fetch(`${url}/api/decks/none/question`)).status, 400);
});
