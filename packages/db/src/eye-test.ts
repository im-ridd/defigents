import { and, asc, eq, gte, lt, sql } from 'drizzle-orm';
import type { Database } from './client.ts';
import { eyeTestDecks, eyeTestQuestions as eyeTestQuestionRows } from './schema/eye-test.ts';

/** The decks of the Eye test (ADR 0061): global tables, the same for everyone who takes the test. */

export type EyeTestQuestionRow = typeof eyeTestQuestionRows.$inferSelect;

/** Adds a deck with its questions; false when it is already there. Another definition under the same id is refused. */
export async function saveEyeTestDeck(
  db: Database,
  definition: unknown,
  questions: readonly Omit<EyeTestQuestionRow, 'deckId'>[],
): Promise<boolean> {
  const rows = questions.map((x) => ({
    number: x.number,
    coin: x.coin,
    starts_at: x.startsAt.toISOString(),
    rule: x.rule,
    market_cost: x.marketCost,
    bars: x.bars.toString('base64'),
  }));
  const result = await db.execute<{ created: boolean }>(
    sql`select app.save_eye_test_deck(${JSON.stringify(definition)}::jsonb, ${JSON.stringify(rows)}::jsonb) as created`,
  );
  return result.rows[0]?.created === true;
}

/** The definitions, in the order they were added. */
export async function eyeTestDefinitions(db: Database): Promise<unknown[]> {
  const rows = await db
    .select({ definition: eyeTestDecks.definition })
    .from(eyeTestDecks)
    .orderBy(asc(eyeTestDecks.createdAt), asc(eyeTestDecks.id));
  return rows.map((x) => x.definition);
}

/** Some questions of a deck in their order, `to` excluded. */
export function eyeTestQuestions(
  db: Database,
  deckId: string,
  { from, to }: { readonly from: number; readonly to: number },
): Promise<EyeTestQuestionRow[]> {
  const q = eyeTestQuestionRows;
  return db
    .select()
    .from(q)
    .where(and(eq(q.deckId, deckId), gte(q.number, from), lt(q.number, to)))
    .orderBy(asc(q.number));
}
