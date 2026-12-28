import { z } from 'zod';
import { HOUR, TIMEFRAMES, type Timeframe } from './bars.ts';
import { InvalidDeckError } from './errors.ts';

const timeframe = z.enum(Object.keys(TIMEFRAMES) as [Timeframe, ...Timeframe[]]);

/** How the questions of a deck are found in the past (the search itself is in tools/eye-test, where the candles are). */
const momentRuleSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('any'), timeframe }),
  z.strictObject({ kind: z.literal('stretched-rsi'), timeframe, below: z.number().positive().max(50) }),
  z.strictObject({ kind: z.literal('sharp-move'), timeframe, times: z.number().positive() }),
  z.strictObject({ kind: z.literal('breakout'), timeframe, candles: z.number().int().positive() }),
]);
export type MomentRule = z.infer<typeof momentRuleSchema>;

export const MOMENT_KINDS = ['any', 'stretched-rsi', 'sharp-move', 'breakout'] as const satisfies MomentRule['kind'][];

const text = z.string().trim().min(1).max(300);
const hours = z.number().int().min(1).max(240);

/** A test: which moments are asked, and how the trades are followed. It never changes once it is in the app. */
export const deckDefinitionSchema = z.strictObject({
  id: z.string().regex(/^[a-z0-9-]{1,40}$/),
  title: text,
  question: text,
  /** A practice deck gives no verdict. */
  practice: z.boolean(),
  seed: z.number().int().positive(),
  questions: z.number().int().min(1).max(500),
  moments: z.array(z.strictObject({ share: z.number().positive(), rule: momentRuleSchema })).min(1),
  /** How long one can keep watching before deciding. */
  waitHours: hours,
  fillHours: hours,
  holdHours: hours,
  /** The simple rule the eye is compared with: against or with the last four hours. */
  robot: z.enum(['against-move', 'with-move']),
  /** The reasons offered as buttons. */
  reasons: z.array(z.string().min(1).max(40)).min(1).max(20),
});
export type DeckDefinition = Readonly<z.infer<typeof deckDefinitionSchema>>;

export function parseDeck(value: unknown): DeckDefinition {
  const parsed = deckDefinitionSchema.safeParse(value);
  if (!parsed.success) throw new InvalidDeckError(`The deck is not valid: ${z.prettifyError(parsed.error)}`);
  return parsed.data;
}

/** The time a question may use after it starts. */
export function span(deck: Pick<DeckDefinition, 'waitHours' | 'fillHours' | 'holdHours'>): number {
  return (deck.waitHours + deck.fillHours + deck.holdHours) * HOUR;
}
