import type { DeckDefinition } from './deck.ts';
import { InvalidEyeAnswerError } from './errors.ts';
import type { Plan } from './plan.ts';

export interface EyeAnswer {
  readonly question: number;
  /** Null is a pass. */
  readonly plan: Plan | null;
  readonly reasons: readonly string[];
  readonly note: string;
  /** Supports and resistances drawn on the chart, in the units shown. */
  readonly levels: readonly number[];
}

/** What the person did, in order. Entries are only ever added: an answer cannot be changed afterwards. */
export type EyeEntry =
  | { readonly kind: 'wait'; readonly question: number; readonly minutes: number }
  | ({ readonly kind: 'answer' } & EyeAnswer);

export interface Progress {
  readonly answers: readonly { readonly answer: EyeAnswer; readonly waitedMinutes: number }[];
  /** The question to answer now, and how long it has been watched. */
  readonly next: number;
  readonly waitedMinutes: number;
}

/** Where the person is, from what they did: closing the page, or changing device, loses nothing. */
export function progressOf(entries: readonly EyeEntry[]): Progress {
  const answers: { answer: EyeAnswer; waitedMinutes: number }[] = [];
  let waitedMinutes = 0;
  for (const entry of entries) {
    if (entry.kind === 'wait') {
      waitedMinutes += entry.minutes;
    } else {
      answers.push({ answer: entry, waitedMinutes });
      waitedMinutes = 0;
    }
  }
  return { answers, next: answers.length, waitedMinutes };
}

const STEP_MINUTES = 5;

/** Lets some time go by before deciding, up to the limit of the deck. */
export function waitProblem(deck: DeckDefinition, waitedMinutes: number, minutes: number): string | null {
  const allowed = Number.isInteger(minutes) && minutes > 0 && minutes % STEP_MINUTES === 0;
  if (allowed && waitedMinutes + minutes <= deck.waitHours * 60) return null;
  return `You can watch for ${String(deck.waitHours)} hours at most, in steps of ${String(STEP_MINUTES)} minutes`;
}

/** An order needs a reason, picked or written: it is what the results are read by. */
export function checkReasons(deck: DeckDefinition, answer: EyeAnswer): void {
  if (answer.plan === null) return;
  if (answer.reasons.length === 0 && answer.note.trim() === '') {
    throw new InvalidEyeAnswerError('Pick at least one reason, or write one');
  }
  if (answer.reasons.some((x) => !deck.reasons.includes(x))) throw new InvalidEyeAnswerError('Unknown reason');
}
