import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DatabaseHandle } from '../src/client.ts';
import { withUser } from '../src/context.ts';
import { eyeTestDefinitions, eyeTestQuestions, saveEyeTestDeck } from '../src/eye-test.ts';
import { eyeTestDecks, eyeTestEntries } from '../src/schema/index.ts';
import { appDatabase, createWorkspace, expectDbRefusal, type Workspace } from './helpers.ts';

const INSUFFICIENT_PRIVILEGE = '42501';
const INVALID_PARAMETER = '22023';
const UNIQUE_VIOLATION = '23505';
const CHECK_VIOLATION = '23514';

const DECK = { id: 'mini', questions: 2 };
const question = (number: number) => ({
  number,
  coin: 'BTC',
  startsAt: new Date('2024-03-01T10:05:00Z'),
  rule: 'any',
  marketCost: 0.00065,
  bars: Buffer.alloc(200, number + 1),
});
const QUESTIONS = [question(0), question(1)];

let handle: DatabaseHandle;
let alice: Workspace;
let bob: Workspace;

beforeAll(async () => {
  handle = appDatabase();
  alice = await createWorkspace(handle.db, 'Eye Alice');
  bob = await createWorkspace(handle.db, 'Eye Bob');
});

afterAll(async () => {
  await handle.close();
});

describe('decks of the eye test (ADR 0061)', () => {
  it('saves a deck once, whole, and never changes it', async () => {
    expect(await saveEyeTestDeck(handle.db, DECK, QUESTIONS)).toBe(true);
    expect(await saveEyeTestDeck(handle.db, DECK, QUESTIONS)).toBe(false);
    await expectDbRefusal(
      saveEyeTestDeck(handle.db, { ...DECK, holdHours: 9 }, QUESTIONS),
      /duplicate|already there/,
      UNIQUE_VIOLATION,
    );

    expect(await eyeTestDefinitions(handle.db)).toEqual([DECK]);
    expect(await eyeTestQuestions(handle.db, 'mini', { from: 1, to: 2 })).toEqual([{ deckId: 'mini', ...question(1) }]);
    expect(await eyeTestQuestions(handle.db, 'mini', { from: 2, to: 3 })).toEqual([]);
    expect((await eyeTestQuestions(handle.db, 'mini', { from: 0, to: 9 })).map((x) => x.number)).toEqual([0, 1]);
  });

  it('refuses a deck with missing or misnumbered questions, leaving nothing behind', async () => {
    const other = { ...DECK, id: 'other' };
    await expectDbRefusal(saveEyeTestDeck(handle.db, other, [question(0)]), /invalid|numbered/, INVALID_PARAMETER);
    await expectDbRefusal(
      saveEyeTestDeck(handle.db, other, [question(0), question(5)]),
      /invalid|numbered/,
      INVALID_PARAMETER,
    );
    await expectDbRefusal(
      saveEyeTestDeck(handle.db, { ...other, id: '../x' }, QUESTIONS),
      /invalid|numbered/,
      INVALID_PARAMETER,
    );
    expect(await eyeTestDefinitions(handle.db)).toHaveLength(1);
  });

  it('cannot be written around the function', async () => {
    await expectDbRefusal(
      handle.db.insert(eyeTestDecks).values({ id: 'x', definition: {} }).execute(),
      /permission denied/,
      INSUFFICIENT_PRIVILEGE,
    );
  });
});

describe('answers of the eye test', () => {
  const entry = (ws: Workspace, position: number, values: { waitedMinutes?: number; answer?: unknown }, at = 0) =>
    withUser(handle.db, ws.userId, (tx) =>
      tx
        .insert(eyeTestEntries)
        .values({ userId: ws.userId, deckId: 'mini', position, question: at, ...values })
        .execute(),
    );
  const read = (ws: Workspace) => withUser(handle.db, ws.userId, (tx) => tx.select().from(eyeTestEntries));

  it('are added in order and seen only by who gave them', async () => {
    await entry(alice, 0, { waitedMinutes: 15 });
    await entry(alice, 1, { answer: { plan: null } });
    await entry(bob, 0, { answer: { plan: null } });
    expect(await read(alice)).toHaveLength(2);
    expect(await read(bob)).toHaveLength(1);
  });

  it('are given once, one at a time', async () => {
    await expectDbRefusal(entry(alice, 1, { waitedMinutes: 5 }, 1), /duplicate|already there/, UNIQUE_VIOLATION);
    await expectDbRefusal(entry(alice, 2, { answer: { plan: null } }), /duplicate|already there/, UNIQUE_VIOLATION);
    await expectDbRefusal(entry(alice, 2, {}, 1), /violates check/, CHECK_VIOLATION);
    await expectDbRefusal(entry(alice, 2, { waitedMinutes: 5, answer: {} }, 1), /violates check/, CHECK_VIOLATION);
  });

  it('are never changed or removed', async () => {
    const mine = eq(eyeTestEntries.userId, alice.userId);
    await expectDbRefusal(
      withUser(handle.db, alice.userId, (tx) => tx.update(eyeTestEntries).set({ question: 1 }).where(mine).execute()),
      /permission denied/,
      INSUFFICIENT_PRIVILEGE,
    );
    await expectDbRefusal(
      withUser(handle.db, alice.userId, (tx) => tx.delete(eyeTestEntries).where(mine).execute()),
      /permission denied/,
      INSUFFICIENT_PRIVILEGE,
    );
  });
});
