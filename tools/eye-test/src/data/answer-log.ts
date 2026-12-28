import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Plan } from '../domain/trade.ts';

/** Everything the person did, in order. Lines are only ever added: an answer cannot be changed afterwards. */
export type LogEntry =
  | { readonly type: 'wait'; readonly question: number; readonly minutes: number; readonly loggedAt: string }
  | {
      readonly type: 'answer';
      readonly question: number;
      readonly loggedAt: string;
      /** Null is a pass. */
      readonly plan: Plan | null;
      readonly reasons: readonly string[];
      readonly note: string;
      /** Supports and resistances drawn on the chart, in the units shown. */
      readonly levels: readonly number[];
    };

export type Answer = Extract<LogEntry, { type: 'answer' }>;

export class AnswerLog {
  readonly #folder: string;

  constructor(folder: string) {
    this.#folder = folder;
  }

  read(deckId: string): LogEntry[] {
    const file = this.#file(deckId);
    if (!existsSync(file)) return [];
    const lines = readFileSync(file, 'utf8').split('\n');
    return lines.filter((line) => line !== '').map((line) => JSON.parse(line) as LogEntry);
  }

  append(deckId: string, entry: LogEntry): void {
    mkdirSync(this.#folder, { recursive: true });
    appendFileSync(this.#file(deckId), `${JSON.stringify(entry)}\n`);
  }

  #file(deckId: string): string {
    return join(this.#folder, `${deckId}.jsonl`);
  }
}
