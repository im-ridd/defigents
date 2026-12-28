import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseDeck, type DeckDefinition, type DeckQuestion } from '../domain/deck.ts';
import { EyeTestError } from '../domain/errors.ts';

interface BuiltDeck {
  readonly fingerprint: string;
  readonly questions: readonly DeckQuestion[];
}

export interface Deck {
  readonly definition: DeckDefinition;
  readonly questions: readonly DeckQuestion[];
}

function fingerprint(deck: DeckDefinition): string {
  return createHash('sha256').update(JSON.stringify(deck)).digest('hex').slice(0, 16);
}

/** The definitions written by hand (in git) and the questions drawn from them (on this PC only). */
export class DeckStore {
  readonly #definitions: string;
  readonly #built: string;

  constructor(definitions: string, built: string) {
    this.#definitions = definitions;
    this.#built = built;
  }

  definitions(): DeckDefinition[] {
    const files = readdirSync(this.#definitions).filter((file) => file.endsWith('.json'));
    return files
      .toSorted((a, b) => a.localeCompare(b))
      .map((file) => parseDeck(JSON.parse(readFileSync(join(this.#definitions, file), 'utf8'))));
  }

  isBuilt(deck: DeckDefinition): boolean {
    return existsSync(this.#file(deck.id)) && this.#read(deck.id).fingerprint === fingerprint(deck);
  }

  save(deck: DeckDefinition, questions: readonly DeckQuestion[]): void {
    mkdirSync(this.#built, { recursive: true });
    const built: BuiltDeck = { fingerprint: fingerprint(deck), questions };
    writeFileSync(this.#file(deck.id), JSON.stringify(built));
  }

  get(id: string): Deck {
    const definition = this.definitions().find((x) => x.id === id);
    if (!definition) throw new EyeTestError('unknown-deck', `There is no deck called ${id}.`);
    if (!this.isBuilt(definition)) {
      throw new EyeTestError('deck-changed', `The deck ${id} is not built, or has changed: run "npm run build-decks".`);
    }
    return { definition, questions: this.#read(id).questions };
  }

  #read(id: string): BuiltDeck {
    return JSON.parse(readFileSync(this.#file(id), 'utf8')) as BuiltDeck;
  }

  #file(id: string): string {
    return join(this.#built, `${id}.json`);
  }
}
