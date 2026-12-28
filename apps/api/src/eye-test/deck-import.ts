import {
  deckDefinitionSchema,
  HOUR,
  InvalidDeckError,
  MOMENT_KINDS,
  span,
  type DeckDefinition,
} from '@defigents/eye-test';
import type { EyeTestQuestionRow } from '@defigents/db';
import { z } from 'zod';
import { deckQuestion } from './deck-question.ts';

/** The archives miss a few hours here and there; only a decision taken at the last moment would need them. */
const TOLERANCE = 6 * HOUR;

/** The file written by `npm run pack` in tools/eye-test. */
const packedDeck = z.strictObject({
  definition: deckDefinitionSchema,
  questions: z.array(
    z.strictObject({
      number: z.number().int().nonnegative(),
      coin: z.string().regex(/^[A-Z0-9]{1,20}$/i),
      at: z.number().int().positive(),
      rule: z.enum(MOMENT_KINDS),
      marketCost: z.number().positive().lt(0.01),
      /** Gzipped candles. */
      bars: z.base64(),
    }),
  ),
});

export interface ImportedDeck {
  readonly definition: DeckDefinition;
  readonly questions: readonly Omit<EyeTestQuestionRow, 'deckId'>[];
}

/** Checks a deck whole, candles included, before anything is saved: afterwards it cannot be corrected. */
export async function readPackedDeck(value: unknown): Promise<ImportedDeck> {
  const parsed = packedDeck.safeParse(value);
  if (!parsed.success) throw new InvalidDeckError(`Invalid deck:\n${z.prettifyError(parsed.error)}`);
  const { definition } = parsed.data;
  const questions = parsed.data.questions.map(({ at, bars, ...x }) => ({
    ...x,
    startsAt: new Date(at),
    bars: Buffer.from(bars, 'base64'),
  }));
  if (questions.length !== definition.questions || questions.some((x, i) => x.number !== i)) {
    throw new InvalidDeckError('The questions are not the ones the deck asks for');
  }
  for (const row of questions) {
    const { at, bars } = await deckQuestion(row);
    const last = bars.future.at(-1)?.time ?? 0;
    if (last < at + span(definition) - TOLERANCE) {
      throw new InvalidDeckError(`Question ${String(row.number)}: the candles end too early`);
    }
  }
  return { definition, questions };
}
