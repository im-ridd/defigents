import { and, asc, desc, eq, isNotNull, isNull, sql } from 'drizzle-orm';
import type { Database, Transaction } from './client.ts';
import { tradeIdeaChoices, tradeIdeas } from './schema/trade-ideas.ts';

/** The trade ideas (Agents 14, ADR 0064). Global table: read directly, written only through two functions. */
type Executor = Database | Transaction;

export type TradeIdeaRow = typeof tradeIdeas.$inferSelect;

export interface TradeIdeaStart {
  readonly signal: string;
  readonly coin: string;
  readonly side: string;
  readonly at: Date;
  readonly entry: string;
  readonly stop: string;
  readonly target: string | null;
  readonly until: Date | null;
  readonly trailing: number | null;
  readonly facts: unknown;
  readonly progress: unknown;
}

export interface TradeIdeaEnd {
  readonly ending: string;
  readonly at: Date;
  readonly exit: string;
  readonly result: number;
}

const written = async (db: Executor, call: ReturnType<typeof sql>): Promise<boolean> => {
  const result = await db.execute<{ written: boolean }>(sql`select ${call} as written`);
  return result.rows[0]?.written ?? false;
};

/** False when it is already there, or its signal still has an open one on that coin. */
export function openTradeIdea(db: Executor, idea: TradeIdeaStart): Promise<boolean> {
  const row = { ...idea, at: idea.at.toISOString(), until: idea.until?.toISOString() ?? null };
  return written(db, sql`app.open_trade_idea(${JSON.stringify(row)}::jsonb)`);
}

/** Saves how far an open idea was followed, and its end if it came; false when it had already ended. */
export function followTradeIdea(
  db: Executor,
  id: string,
  progress: unknown,
  end: TradeIdeaEnd | null,
): Promise<boolean> {
  const step = { progress, end: end === null ? null : { ...end, at: end.at.toISOString() } };
  return written(db, sql`app.follow_trade_idea(${id}::uuid, ${JSON.stringify(step)}::jsonb)`);
}

export function openTradeIdeas(db: Executor, signal: string, coin: string): Promise<TradeIdeaRow[]> {
  const t = tradeIdeas;
  return db
    .select()
    .from(t)
    .where(and(eq(t.signal, signal), eq(t.coin, coin), isNull(t.ending)))
    .orderBy(asc(t.at));
}

export async function tradeIdea(db: Executor, id: string): Promise<TradeIdeaRow | undefined> {
  const [row] = await db.select().from(tradeIdeas).where(eq(tradeIdeas.id, id));
  return row;
}

/** Every open idea, the newest first. */
export function allOpenTradeIdeas(db: Executor): Promise<TradeIdeaRow[]> {
  return db
    .select()
    .from(tradeIdeas)
    .where(isNull(tradeIdeas.ending))
    .orderBy(desc(tradeIdeas.at), asc(tradeIdeas.coin));
}

/** The last ones that ended. */
export function endedTradeIdeas(db: Executor, limit: number): Promise<TradeIdeaRow[]> {
  const t = tradeIdeas;
  return db.select().from(t).where(isNotNull(t.ending)).orderBy(desc(t.endedAt), asc(t.coin)).limit(limit);
}

export interface TradeIdeaOutcome {
  readonly signal: string;
  /** What the current user chose, if they did. */
  readonly choice: string | null;
  readonly result: number | null;
}

/** Every idea that ended, with the current user's choice: call it inside `withUser`. */
export function tradeIdeaOutcomes(tx: Transaction): Promise<TradeIdeaOutcome[]> {
  const [t, c] = [tradeIdeas, tradeIdeaChoices];
  return tx
    .select({ signal: t.signal, choice: c.choice, result: t.result })
    .from(t)
    .leftJoin(c, eq(c.ideaId, t.id))
    .where(isNotNull(t.ending));
}
