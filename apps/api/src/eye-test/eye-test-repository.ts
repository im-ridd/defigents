import { databaseError, eyeTestDefinitions, eyeTestQuestions, schema, withUser, type Database } from '@defigents/db';
import type { EyeTestQuestionRow } from '@defigents/db';
import { deckDefinitionSchema, StaleQuestionError, type DeckDefinition, type EyeEntry } from '@defigents/eye-test';
import { asc, eq } from 'drizzle-orm';
import { z } from 'zod';

const { eyeTestEntries } = schema;

const UNIQUE_VIOLATION = '23505';

const price = z.number();
const savedAnswer = z.object({
  plan: z.object({ side: z.enum(['long', 'short']), limit: price.nullable(), stop: price, target: price }).nullable(),
  reasons: z.array(z.string()),
  note: z.string(),
  levels: z.array(price),
});

function entryOf(row: typeof eyeTestEntries.$inferSelect): EyeEntry {
  const { question, waitedMinutes, answer } = row;
  if (waitedMinutes !== null) return { kind: 'wait', question, minutes: waitedMinutes };
  return { kind: 'answer', question, ...savedAnswer.parse(answer) };
}

/** The decks of the Eye test, the same for everyone, and what a person did in them (ADR 0061). */
export class EyeTestRepository {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  async decks(): Promise<DeckDefinition[]> {
    return z.array(deckDefinitionSchema).parse(await eyeTestDefinitions(this.#db));
  }

  questions(deckId: string, from: number, to: number): Promise<EyeTestQuestionRow[]> {
    return eyeTestQuestions(this.#db, deckId, { from, to });
  }

  /** What the person did, in order, by deck. */
  async entries(userId: string): Promise<ReadonlyMap<string, EyeEntry[]>> {
    const rows = await withUser(this.#db, userId, (tx) =>
      tx.select().from(eyeTestEntries).orderBy(asc(eyeTestEntries.position)),
    );
    const byDeck = new Map<string, EyeEntry[]>();
    for (const row of rows) byDeck.set(row.deckId, [...(byDeck.get(row.deckId) ?? []), entryOf(row)]);
    return byDeck;
  }

  async entriesOf(userId: string, deckId: string): Promise<EyeEntry[]> {
    const rows = await withUser(this.#db, userId, (tx) =>
      tx.select().from(eyeTestEntries).where(eq(eyeTestEntries.deckId, deckId)).orderBy(asc(eyeTestEntries.position)),
    );
    return rows.map(entryOf);
  }

  /** Adds an entry after the `position` ones already read. Refused when another device added one meanwhile. */
  async add(userId: string, deckId: string, position: number, entry: EyeEntry): Promise<void> {
    const { question } = entry;
    const values =
      entry.kind === 'wait' ? { waitedMinutes: entry.minutes } : { answer: savedAnswer.parse({ ...entry }) };
    try {
      await withUser(this.#db, userId, (tx) =>
        tx.insert(eyeTestEntries).values({ userId, deckId, position, question, ...values }),
      );
    } catch (error) {
      if (databaseError(error)?.code === UNIQUE_VIOLATION) throw new StaleQuestionError();
      throw error;
    }
  }
}
