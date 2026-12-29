import {
  allOpenTradeIdeas,
  databaseError,
  endedTradeIdeas,
  schema,
  tradeIdea,
  tradeIdeaOutcomes,
  withUser,
  type Database,
  type TradeIdeaOutcome,
  type TradeIdeaRow,
} from '@defigents/db';
import { IDEA_SIGNALS, type IdeaChoice, type IdeaFacts, type IdeaSignal } from '@defigents/strategies';
import { z } from 'zod';

const { tradeIdeaChoices } = schema;

const UNIQUE_VIOLATION = '23505';
/** The policy refuses a choice on an idea that already ended. */
const INSUFFICIENT_PRIVILEGE = '42501';

const savedFacts = z.object({
  range: z.object({ top: z.number(), bottom: z.number(), from: z.number() }).nullable(),
  volume: z.number().nullable(),
  btcSwings: z.enum(['calm', 'agitated']).nullable(),
  // The ideas of the first hours have none.
  btcDay: z.number().nullable().default(null),
});
const savedProgress = z.object({ stop: z.number(), atr: z.number().nullable() });

export type SavedIdea = Omit<TradeIdeaRow, 'signal' | 'side' | 'facts' | 'progress'> & {
  readonly signal: IdeaSignal;
  readonly side: 'long' | 'short';
  readonly facts: IdeaFacts;
  readonly stopNow: number;
  /** How far behind the best price its stop follows; null when it stays. */
  readonly trail: number | null;
};

export type Outcome = Omit<TradeIdeaOutcome, 'signal' | 'choice'> & {
  readonly signal: IdeaSignal;
  readonly choice: IdeaChoice | null;
};

const signalSchema = z.enum(IDEA_SIGNALS);
const choiceOf = (value: string | null): IdeaChoice | null => (value === 'take' || value === 'pass' ? value : null);

function savedIdea({ progress, ...row }: TradeIdeaRow): SavedIdea {
  const { stop, atr } = savedProgress.parse(progress);
  return {
    ...row,
    signal: signalSchema.parse(row.signal),
    side: row.side === 'long' ? 'long' : 'short',
    facts: savedFacts.parse(row.facts),
    stopNow: stop,
    trail: row.trailing === null || atr === null ? null : row.trailing * atr,
  };
}

/** The trade ideas, the same for everyone, and what a person chose on them (Agents 14, ADR 0064). */
export class TradeIdeaRepository {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  async open(): Promise<SavedIdea[]> {
    return (await allOpenTradeIdeas(this.#db)).map(savedIdea);
  }

  async ended(limit: number): Promise<SavedIdea[]> {
    return (await endedTradeIdeas(this.#db, limit)).map(savedIdea);
  }

  async one(id: string): Promise<SavedIdea | undefined> {
    const row = await tradeIdea(this.#db, id);
    return row === undefined ? undefined : savedIdea(row);
  }

  /** Every idea that ended, with what the person chose. */
  async outcomes(userId: string): Promise<Outcome[]> {
    const rows = await withUser(this.#db, userId, tradeIdeaOutcomes);
    return rows.map(({ signal, choice, result }) => ({
      signal: signalSchema.parse(signal),
      choice: choiceOf(choice),
      result,
    }));
  }

  /** What the person chose, by idea. */
  async choices(userId: string): Promise<ReadonlyMap<string, IdeaChoice>> {
    const rows = await withUser(this.#db, userId, (tx) =>
      tx.select({ ideaId: tradeIdeaChoices.ideaId, choice: tradeIdeaChoices.choice }).from(tradeIdeaChoices),
    );
    return new Map(rows.map(({ ideaId, choice }) => [ideaId, choice === 'take' ? 'take' : 'pass']));
  }

  /** False when it was already made, or the idea ended meanwhile. */
  async choose(userId: string, ideaId: string, choice: IdeaChoice, price: string): Promise<boolean> {
    try {
      await withUser(this.#db, userId, (tx) => tx.insert(tradeIdeaChoices).values({ userId, ideaId, choice, price }));
      return true;
    } catch (error) {
      const code = databaseError(error)?.code;
      if (code === UNIQUE_VIOLATION || code === INSUFFICIENT_PRIVILEGE) return false;
      throw error;
    }
  }
}
