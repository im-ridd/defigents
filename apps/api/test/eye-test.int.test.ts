import { gzipSync } from 'node:zlib';
import {
  eyeTestDecksResponse,
  eyeTestOutcomeResponse,
  eyeTestQuestionResponse,
  eyeTestResultsResponse,
  type CreateInviteResponse,
  type EyeTestAnswerBody,
  type EyeTestQuestion,
} from '@defigents/api-contract';
import { saveEyeTestDeck } from '@defigents/db';
import { DAY, HOUR, MINUTE, packBars, span } from '@defigents/eye-test';
import { deckWith, randomWalk, START } from '@defigents/eye-test/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ZodType } from 'zod';
import { readPackedDeck } from '../src/eye-test/deck-import.ts';
import {
  acceptInvite,
  errorCode,
  setupAccount,
  startApp,
  type ApiResponse,
  type TestApp,
  type TestClient,
} from './support/harness.ts';

const DECK = deckWith({ id: 'api-mini' });
const PATH = `/api/eye-test/decks/${DECK.id}`;
const AT = START + 40 * DAY + 7 * HOUR + 25 * MINUTE;

const base = randomWalk(50);
const packed = {
  definition: DECK,
  questions: [0, 1, 2, 3].map((number) => {
    const at = AT + number * DAY;
    const bars = packBars(
      base.filter((x) => x.time < at + span(DECK)),
      at,
    );
    const zipped = gzipSync(JSON.stringify(bars)).toString('base64');
    return { number, coin: 'SECRET', at, rule: 'any', marketCost: 0.0005, bars: zipped };
  }),
};

let t: TestApp;
let alice: TestClient;
let bob: TestClient;

beforeAll(async () => {
  t = await startApp();
  alice = (await setupAccount(t.app, 'Alice eye')).client;
  const invite = (await alice.post('/api/invites', {})).body as CreateInviteResponse;
  bob = (await acceptInvite(t.app, invite.url, 'Bob eye')).client;
  const { definition, questions } = await readPackedDeck(packed);
  await saveEyeTestDeck(t.database.db, definition, questions);
});

afterAll(async () => {
  await t.close();
});

function bodyOf<T>(response: ApiResponse, schema: ZodType<T>): T {
  expect(response.status, JSON.stringify(response.body).slice(0, 500)).toBe(200);
  return schema.parse(response.body);
}

async function asked(): Promise<EyeTestQuestion> {
  const { question } = bodyOf(await alice.get(`${PATH}/question`), eyeTestQuestionResponse);
  if (question === null) throw new Error('The deck is finished');
  return question;
}

const passOn = ({ number, waitedMinutes }: Pick<EyeTestQuestion, 'number' | 'waitedMinutes'>): EyeTestAnswerBody => ({
  question: number,
  waitedMinutes,
  plan: null,
  reasons: [],
  note: '',
  levels: [],
});
const buy = (now: EyeTestQuestion): EyeTestAnswerBody => ({
  ...passOn(now),
  plan: { side: 'long', limit: null, stop: now.price - now.range, target: now.price + now.range },
  reasons: ['RSI'],
  levels: [99],
});

describe('Eye test (ADR 0061)', () => {
  it('is only for the operator', async () => {
    const pass = passOn({ number: 0, waitedMinutes: 0 });
    for (const response of await Promise.all([
      bob.get('/api/eye-test/decks'),
      bob.get(`${PATH}/question`),
      bob.get(`${PATH}/results`),
      bob.post(`${PATH}/wait`, { question: 0, waitedMinutes: 0, minutes: 5 }),
      bob.post(`${PATH}/answer`, pass),
    ])) {
      expect(response.status).toBe(404);
    }
    expect((await alice.get('/api/eye-test/decks/nothing/question')).status).toBe(404);
  });

  it('shows the past only, and neither the coin nor the date', async () => {
    const response = await alice.get(`${PATH}/question`);
    const { question } = bodyOf(response, eyeTestQuestionResponse);
    for (const chart of Object.values(question?.charts ?? {})) expect(chart.minutes.every((x) => x < 0)).toBe(true);
    const text = JSON.stringify(response.body);
    expect(text).not.toMatch(/SECRET|2022-/);
    // No instant either: they are the only whole numbers this long.
    expect(text).not.toMatch(/[^.\d]\d{9,}/);
  });

  it('lets time go by, and refuses a page left behind by another device', async () => {
    const first = await asked();
    const wait = { question: 0, waitedMinutes: 0, minutes: 60 };
    const { question } = bodyOf(await alice.post(`${PATH}/wait`, wait), eyeTestQuestionResponse);
    expect(question).toMatchObject({ number: 0, waitedMinutes: 60, waitLeftMinutes: 60 });
    expect(question?.charts['5m'].close.at(-13)).toBeCloseTo(first.charts['5m'].close.at(-1) ?? 0, 3);

    for (const stale of [await alice.post(`${PATH}/wait`, wait), await alice.post(`${PATH}/answer`, buy(first))]) {
      expect(stale.status).toBe(409);
      expect(errorCode(stale)).toBe('STALE_QUESTION');
    }
    const tooLong = await alice.post(`${PATH}/wait`, { question: 0, waitedMinutes: 60, minutes: 65 });
    expect([tooLong.status, errorCode(tooLong)]).toEqual([422, 'INVALID_EYE_ANSWER']);
  });

  it('takes an answer once, with a reason, and then shows what happened', async () => {
    const now = await asked();
    const wrong = await alice.post(`${PATH}/answer`, { ...buy(now), reasons: [] });
    expect([wrong.status, errorCode(wrong)]).toEqual([422, 'INVALID_EYE_ANSWER']);

    // Two devices at once: one answer is taken.
    const both = await Promise.all([alice.post(`${PATH}/answer`, buy(now)), alice.post(`${PATH}/answer`, buy(now))]);
    expect(both.map((x) => x.status).toSorted((a, b) => a - b)).toEqual([200, 409]);
    const taken = both.find((x) => x.status === 200)!;
    const outcome = bodyOf(taken, eyeTestOutcomeResponse);
    expect(outcome.status).toBe('closed');
    expect(outcome.charts['5m'].minutes.at(-1)).toBeGreaterThan(0);
    expect((await asked()).number).toBe(1);
  });

  it('says how it went, and what the charts were only after the last question', async () => {
    const early = await alice.get(`${PATH}/results`);
    expect(bodyOf(early, eyeTestResultsResponse)).toMatchObject({ passed: null, reveal: [], net: { count: 1 } });
    expect(JSON.stringify(early.body)).not.toMatch(/SECRET|2022-/);
    for (const number of [1, 2, 3]) {
      bodyOf(await alice.post(`${PATH}/answer`, passOn({ number, waitedMinutes: 0 })), eyeTestOutcomeResponse);
    }
    const late = bodyOf(await alice.get(`${PATH}/results`), eyeTestResultsResponse);
    expect(late).toMatchObject({ passed: false, passes: 3, robot: { rule: 'against-move' } });
    expect(late.reveal[0]).toMatchObject({ coin: 'SECRET', at: new Date(AT).toISOString() });
    const { deck, question } = bodyOf(await alice.get(`${PATH}/question`), eyeTestQuestionResponse);
    expect([deck.answered, question]).toEqual([4, null]);
    expect((await alice.post(`${PATH}/answer`, passOn({ number: 4, waitedMinutes: 0 }))).status).toBe(409);
    expect(bodyOf(await alice.get('/api/eye-test/decks'), eyeTestDecksResponse).decks).toEqual([deck]);
  });
});

describe('decks to load', () => {
  it('are checked whole, candles included', async () => {
    const [first, ...others] = packed.questions;
    const damaged = { ...first, bars: gzipSync('{}').toString('base64') };
    await expect(readPackedDeck({ ...packed, questions: [damaged, ...others] })).rejects.toThrow(/missing or damaged/);
    await expect(readPackedDeck({ ...packed, questions: others })).rejects.toThrow(/not the ones/);
    await expect(readPackedDeck({ ...packed, definition: { ...DECK, holdHours: 48 } })).rejects.toThrow(/too early/);
    await expect(readPackedDeck({ definition: {} })).rejects.toThrow(/Invalid deck/);
  });
});
