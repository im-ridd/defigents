import type { Answer, LogEntry } from '../data/answer-log.ts';

export interface Progress {
  readonly answers: readonly { readonly answer: Answer; readonly waitedMinutes: number }[];
  /** The question to answer now, and how long it has been watched. */
  readonly next: number;
  readonly waitedMinutes: number;
}

/** Where the person is, from what they did: closing the page loses nothing. */
export function progressOf(entries: readonly LogEntry[]): Progress {
  const answers: { answer: Answer; waitedMinutes: number }[] = [];
  let waitedMinutes = 0;
  for (const entry of entries) {
    if (entry.type === 'wait') {
      waitedMinutes += entry.minutes;
    } else {
      answers.push({ answer: entry, waitedMinutes });
      waitedMinutes = 0;
    }
  }
  return { answers, next: answers.length, waitedMinutes };
}
