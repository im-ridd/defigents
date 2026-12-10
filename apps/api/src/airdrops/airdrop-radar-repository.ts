import { schema, withUser, type Database, type Transaction } from '@defigents/db';
import { and, asc, eq, isNotNull, sql } from 'drizzle-orm';

const { airdropCandidates, airdropPosts, airdropProjects, airdropProposals } = schema;

export interface CandidateRow {
  readonly id: string;
  readonly name: string;
  readonly state: string;
  readonly stateAt: Date;
  readonly note: string;
  readonly projectId: string | null;
  readonly createdAt: Date;
}

/** A post about a candidate, without the post's text. */
export interface SignalRow {
  readonly id: string;
  readonly candidateId: string;
  readonly name: string;
  readonly project: unknown;
  readonly source: string;
  readonly kind: string | null;
  readonly summary: string | null;
  readonly postedAt: Date;
}

/** A signal with its post's text and link. */
export interface SignalPost extends SignalRow {
  readonly postText: string;
  readonly postUrl: string | null;
}

export interface NamedRow {
  readonly id: string;
  readonly name: string;
}

export interface RadarRead {
  readonly candidates: readonly CandidateRow[];
  /** Oldest post first. */
  readonly signals: readonly SignalRow[];
  readonly cards: readonly NamedRow[];
}

export interface CandidateRead {
  readonly candidate: CandidateRow;
  /** Oldest post first. */
  readonly signals: readonly SignalPost[];
  /** The other candidates (not cards) and the cards. */
  readonly candidates: readonly CandidateRow[];
  readonly cards: readonly NamedRow[];
}

const postJoin = and(
  eq(airdropPosts.source, airdropProposals.source),
  eq(airdropPosts.postId, airdropProposals.postId),
);

const signalColumns = {
  id: airdropProposals.id,
  candidateId: sql<string>`${airdropProposals.candidateId}`,
  name: airdropProposals.name,
  project: airdropProposals.project,
  source: airdropProposals.source,
  kind: airdropPosts.kind,
  summary: airdropPosts.summary,
  postedAt: airdropPosts.postedAt,
};

function candidatesOf(tx: Transaction) {
  return tx.select().from(airdropCandidates).orderBy(asc(airdropCandidates.createdAt));
}

function cardsOf(tx: Transaction) {
  return tx
    .select({ id: airdropProjects.id, name: airdropProjects.name })
    .from(airdropProjects)
    .orderBy(asc(airdropProjects.name));
}

async function ok(tx: Transaction, query: ReturnType<typeof sql>): Promise<boolean> {
  const { rows } = await tx.execute<{ ok: boolean }>(query);
  return rows[0]?.ok === true;
}

/**
 * The radar (Fase 2 A8c, ADR 0038), read by the platform's own account (the tables are global,
 * readable by the app role) and decided through the definer functions of migration 0090, which
 * answer nobody else.
 */
export class AirdropRadarRepository {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  radar(userId: string): Promise<RadarRead> {
    return withUser(this.#db, userId, async (tx) => ({
      candidates: await candidatesOf(tx),
      signals: await tx
        .select(signalColumns)
        .from(airdropProposals)
        .innerJoin(airdropPosts, postJoin)
        .where(isNotNull(airdropProposals.candidateId))
        .orderBy(asc(airdropPosts.postedAt), asc(airdropProposals.createdAt)),
      cards: await cardsOf(tx),
    }));
  }

  /** A candidate with its posts; undefined when there is none with that id. */
  candidate(userId: string, id: string): Promise<CandidateRead | undefined> {
    return withUser(this.#db, userId, async (tx) => {
      const all = await candidatesOf(tx);
      const candidate = all.find((c) => c.id === id);
      if (!candidate) return undefined;
      const signals = await tx
        .select({ ...signalColumns, postText: airdropPosts.text, postUrl: airdropPosts.url })
        .from(airdropProposals)
        .innerJoin(airdropPosts, postJoin)
        .where(eq(airdropProposals.candidateId, id))
        .orderBy(asc(airdropPosts.postedAt), asc(airdropProposals.createdAt));
      return {
        candidate,
        signals,
        candidates: all.filter((c) => c.id !== id && c.state !== 'card'),
        cards: await cardsOf(tx),
      };
    });
  }

  /** Sets the state and the note (null keeps each); false when nothing matched or the caller may not. */
  update(userId: string, id: string, state: string | null, note: string | null): Promise<boolean> {
    return withUser(this.#db, userId, (tx) =>
      ok(tx, sql`SELECT app.airdrop_set_candidate(${id}::uuid, ${state}, ${note}) AS ok`),
    );
  }

  /** Merges the candidate into another candidate or into a card; false when a side is missing. */
  merge(userId: string, id: string, into: { candidate: string | null; card: string | null }): Promise<boolean> {
    return withUser(this.#db, userId, (tx) =>
      ok(tx, sql`SELECT app.airdrop_merge_candidate(${id}::uuid, ${into.candidate}::uuid, ${into.card}::uuid) AS ok`),
    );
  }

  /** Closes the candidate on the card written from it; false when a side is missing. */
  toCard(userId: string, id: string, projectId: string): Promise<boolean> {
    return withUser(this.#db, userId, (tx) =>
      ok(tx, sql`SELECT app.airdrop_candidate_to_card(${id}::uuid, ${projectId}::uuid) AS ok`),
    );
  }
}
