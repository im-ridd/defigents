import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { InvalidDeckError, parseDeck, type DeckDefinition } from '../../../packages/eye-test/src/index.ts';
import type { DrawnQuestion } from './drawing.ts';

interface DrawnDeck {
  readonly fingerprint: string;
  readonly questions: readonly DrawnQuestion[];
}

function fingerprint(deck: DeckDefinition): string {
  return createHash('sha256').update(JSON.stringify(deck)).digest('hex').slice(0, 16);
}

/** The definitions written by hand (in git) and the questions drawn from them (on this PC only). */
export class DeckFiles {
  readonly #definitions: string;
  readonly #drawn: string;

  constructor(definitions: string, drawn: string) {
    this.#definitions = definitions;
    this.#drawn = drawn;
  }

  definitions(): DeckDefinition[] {
    const files = readdirSync(this.#definitions).filter((file) => file.endsWith('.json'));
    return files
      .toSorted((a, b) => a.localeCompare(b))
      .map((file) => parseDeck(JSON.parse(readFileSync(join(this.#definitions, file), 'utf8'))));
  }

  isDrawn(deck: DeckDefinition): boolean {
    return existsSync(this.#file(deck.id)) && this.#read(deck.id).fingerprint === fingerprint(deck);
  }

  save(deck: DeckDefinition, questions: readonly DrawnQuestion[]): void {
    mkdirSync(this.#drawn, { recursive: true });
    const drawn: DrawnDeck = { fingerprint: fingerprint(deck), questions };
    writeFileSync(this.#file(deck.id), JSON.stringify(drawn));
  }

  questions(deck: DeckDefinition): readonly DrawnQuestion[] {
    if (!this.isDrawn(deck)) {
      throw new InvalidDeckError(`The deck ${deck.id} is new or has changed: run "npm run draw" first.`);
    }
    return this.#read(deck.id).questions;
  }

  #read(id: string): DrawnDeck {
    return JSON.parse(readFileSync(this.#file(id), 'utf8')) as DrawnDeck;
  }

  #file(id: string): string {
    return join(this.#drawn, `${id}.json`);
  }
}
