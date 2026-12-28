import type {
  EyeTestAnswerBody,
  EyeTestDecksResponse,
  EyeTestDeckView,
  EyeTestOutcomeResponse,
  EyeTestQuestionResponse,
  EyeTestResultsResponse,
  EyeTestWaitBody,
} from '@defigents/api-contract';
import type { EyeTestQuestionRow } from '@defigents/db';
import {
  answered,
  ask,
  buildResults,
  InvalidDeckError,
  InvalidEyeAnswerError,
  progressOf,
  settle,
  StaleQuestionError,
  waitProblem,
  type AnsweredQuestion,
  type DeckDefinition,
  type DeckQuestion,
  type EyeEntry,
  type Progress,
} from '@defigents/eye-test';
import type { SessionContext } from '../auth/session.ts';
import { NotFoundError } from '../errors.ts';
import { deckQuestion } from './deck-question.ts';

/** Where the decks and the answers are. */
export interface EyeTestStore {
  decks(): Promise<DeckDefinition[]>;
  questions(deckId: string, from: number, to: number): Promise<EyeTestQuestionRow[]>;
  entries(userId: string): Promise<ReadonlyMap<string, EyeEntry[]>>;
  entriesOf(userId: string, deckId: string): Promise<EyeEntry[]>;
  add(userId: string, deckId: string, position: number, entry: EyeEntry): Promise<void>;
}

export interface EyeTestServiceDeps {
  readonly repository: EyeTestStore;
  readonly isOperator: (userId: string) => Promise<boolean>;
}

/** Questions read together for the results: each one takes a third of a megabyte once open. */
const BATCH = 20;

/** Where a person is in a deck. */
interface Place {
  readonly deck: DeckDefinition;
  readonly progress: Progress;
  /** How many entries were read: the next one goes after them. */
  readonly position: number;
}

function deckView(deck: DeckDefinition, progress: Progress): EyeTestDeckView {
  const { id, title, question, practice, questions } = deck;
  return { id, title, question, practice, questions, answered: progress.answers.length };
}

/**
 * The Eye test (ADR 0061): decisions on hidden past charts, only for the platform's own account. Coins and dates never
 * leave the server before the last question of a deck.
 */
export class EyeTestService {
  readonly #store: EyeTestStore;
  readonly #isOperator: EyeTestServiceDeps['isOperator'];

  constructor({ repository, isOperator }: EyeTestServiceDeps) {
    this.#store = repository;
    this.#isOperator = isOperator;
  }

  async decks({ userId }: SessionContext): Promise<EyeTestDecksResponse> {
    await this.#operatorOnly(userId);
    const [decks, entries] = await Promise.all([this.#store.decks(), this.#store.entries(userId)]);
    return { decks: decks.map((deck) => deckView(deck, progressOf(entries.get(deck.id) ?? []))) };
  }

  async question({ userId }: SessionContext, deckId: string): Promise<EyeTestQuestionResponse> {
    return this.#show(await this.#place(userId, deckId));
  }

  async wait({ userId }: SessionContext, deckId: string, body: EyeTestWaitBody): Promise<EyeTestQuestionResponse> {
    const place = await this.#placeShown(userId, deckId, body);
    const { deck, progress, position } = place;
    const { question, minutes } = body;
    const problem = waitProblem(deck, progress.waitedMinutes, minutes);
    if (problem !== null) throw new InvalidEyeAnswerError(problem);
    await this.#store.add(userId, deckId, position, { kind: 'wait', question, minutes });
    return this.#show({ ...place, progress: { ...progress, waitedMinutes: progress.waitedMinutes + minutes } });
  }

  async answer({ userId }: SessionContext, deckId: string, body: EyeTestAnswerBody): Promise<EyeTestOutcomeResponse> {
    const { deck, position } = await this.#placeShown(userId, deckId, body);
    const { waitedMinutes, ...answer } = body;
    const question = await this.#question(deckId, body.question);
    const outcome = settle(deck, question, waitedMinutes, answer);
    // Saved before it is shown: whoever sees an outcome has already given the answer.
    await this.#store.add(userId, deckId, position, { kind: 'answer', ...answer });
    return outcome;
  }

  async results({ userId }: SessionContext, deckId: string): Promise<EyeTestResultsResponse> {
    const { deck, progress } = await this.#place(userId, deckId);
    const { robot, ...results } = buildResults(deck, await this.#answered(deckId, progress));
    return { deck: deckView(deck, progress), ...results, robot: { rule: deck.robot, summary: robot } };
  }

  async #operatorOnly(userId: string): Promise<void> {
    if (!(await this.#isOperator(userId))) throw new NotFoundError('Not found');
  }

  async #place(userId: string, deckId: string): Promise<Place> {
    await this.#operatorOnly(userId);
    const [decks, entries] = await Promise.all([this.#store.decks(), this.#store.entriesOf(userId, deckId)]);
    const deck = decks.find((x) => x.id === deckId);
    if (deck === undefined) throw new NotFoundError('Test not found');
    return { deck, progress: progressOf(entries), position: entries.length };
  }

  /** The same, only if the page still shows where the person is: a decision holds for the chart it was made on. */
  async #placeShown(
    userId: string,
    deckId: string,
    shown: { readonly question: number; readonly waitedMinutes: number },
  ): Promise<Place> {
    const place = await this.#place(userId, deckId);
    const { next, waitedMinutes } = place.progress;
    if (shown.question !== next || shown.waitedMinutes !== waitedMinutes || next >= place.deck.questions) {
      throw new StaleQuestionError();
    }
    return place;
  }

  async #question(deckId: string, number: number): Promise<DeckQuestion> {
    const [row] = await this.#store.questions(deckId, number, number + 1);
    if (row === undefined) throw new InvalidDeckError(`Question ${String(number + 1)} is missing`);
    return deckQuestion(row);
  }

  async #show({ deck, progress }: Place): Promise<EyeTestQuestionResponse> {
    const view = deckView(deck, progress);
    if (progress.next >= deck.questions) return { deck: view, question: null };
    const { waitedMinutes, next } = progress;
    const asked = ask(await this.#question(deck.id, next), waitedMinutes);
    return {
      deck: view,
      question: {
        number: next,
        ...asked,
        waitedMinutes,
        waitLeftMinutes: deck.waitHours * 60 - waitedMinutes,
        fillHours: deck.fillHours,
        holdHours: deck.holdHours,
        reasons: deck.reasons,
      },
    };
  }

  async #answered(deckId: string, { answers }: Progress): Promise<AnsweredQuestion[]> {
    const done: AnsweredQuestion[] = [];
    for (let from = 0; from < answers.length; from += BATCH) {
      for (const row of await this.#store.questions(deckId, from, Math.min(from + BATCH, answers.length))) {
        const given = answers[row.number];
        if (given) done.push(answered(await deckQuestion(row), given.answer, given.waitedMinutes));
      }
    }
    return done;
  }
}
