import { databaseError, schema, withUser, type Database, type Transaction } from '@defigents/db';
import { and, asc, count, eq, sql } from 'drizzle-orm';
import { AirdropExistsError, NotFoundError } from '../errors.ts';
import type { CardRecord } from './airdrop-repository.ts';

const { airdropPosts, airdropProjects, airdropProposals } = schema;

const UNIQUE_VIOLATION = '23505';
/** Open proposals listed at most: the operator works through them oldest first. */
const PROPOSALS_LISTED = 200;

export interface ProposalRow {
  readonly id: string;
  readonly name: string;
  readonly projectId: string | null;
  readonly project: unknown;
  readonly source: string;
  readonly kind: string | null;
  readonly summary: string | null;
  readonly postedAt: Date;
  readonly postText: string;
  readonly postUrl: string | null;
}

export interface InboxRead {
  readonly proposals: readonly Omit<ProposalRow, 'project' | 'postText' | 'postUrl'>[];
  readonly cards: readonly { readonly id: string; readonly name: string }[];
  readonly pendingPosts: number;
  readonly failedPosts: number;
}

export interface Approval {
  readonly projectId: string | null;
  readonly card: CardRecord;
  readonly update: string | null;
}

const summaryColumns = {
  id: airdropProposals.id,
  name: airdropProposals.name,
  projectId: airdropProposals.projectId,
  source: airdropProposals.source,
  kind: airdropPosts.kind,
  summary: airdropPosts.summary,
  postedAt: airdropPosts.postedAt,
};

const postJoin = and(
  eq(airdropPosts.source, airdropProposals.source),
  eq(airdropPosts.postId, airdropProposals.postId),
);

async function postsIn(tx: Transaction, state: 'pending' | 'failed'): Promise<number> {
  const [row] = await tx.select({ n: count() }).from(airdropPosts).where(eq(airdropPosts.state, state));
  return row?.n ?? 0;
}

async function openProposal(tx: Transaction, id: string): Promise<ProposalRow | undefined> {
  const [row] = await tx
    .select({
      ...summaryColumns,
      project: airdropProposals.project,
      postText: airdropPosts.text,
      postUrl: airdropPosts.url,
    })
    .from(airdropProposals)
    .innerJoin(airdropPosts, postJoin)
    .where(and(eq(airdropProposals.id, id), eq(airdropProposals.state, 'open')));
  return row;
}

/**
 * The airdrop inbox (Fase 2 A2): the proposals the model made from the channel's posts, read by
 * the platform's own account (the tables are global, readable by the app role), and decided
 * through the definer functions of migration 0078, which answer nobody else.
 */
export class AirdropInboxRepository {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  inbox(userId: string): Promise<InboxRead> {
    return withUser(this.#db, userId, async (tx) => {
      const proposals = await tx
        .select(summaryColumns)
        .from(airdropProposals)
        .innerJoin(airdropPosts, postJoin)
        .where(eq(airdropProposals.state, 'open'))
        .orderBy(asc(airdropPosts.postedAt), asc(airdropProposals.createdAt))
        .limit(PROPOSALS_LISTED);
      const cards = await tx.select({ id: airdropProjects.id, name: airdropProjects.name }).from(airdropProjects);
      return { proposals, cards, pendingPosts: await postsIn(tx, 'pending'), failedPosts: await postsIn(tx, 'failed') };
    });
  }

  proposal(
    userId: string,
    id: string,
  ): Promise<{ proposal: ProposalRow; cards: { id: string; name: string }[] } | undefined> {
    return withUser(this.#db, userId, async (tx) => {
      const proposal = await openProposal(tx, id);
      if (!proposal) return undefined;
      const cards = await tx.select({ id: airdropProjects.id, name: airdropProjects.name }).from(airdropProjects);
      return { proposal, cards };
    });
  }

  /**
   * Saves the card (new, or replacing one), adds the timeline line dated and linked to the post,
   * and closes the proposal, all together. The card's id; undefined when the proposal is no longer
   * open, the card does not exist or the caller may not.
   */
  async approve(userId: string, proposalId: string, approval: Approval): Promise<string | undefined> {
    try {
      return await withUser(this.#db, userId, async (tx) => {
        const proposal = await openProposal(tx, proposalId);
        if (!proposal) return undefined;
        const saved = await tx.execute<{ id: string | null }>(
          sql`SELECT app.airdrop_save(${approval.projectId}::uuid, ${JSON.stringify(approval.card)}::jsonb) AS id`,
        );
        const id = saved.rows[0]?.id ?? undefined;
        if (id === undefined) return undefined;
        if (approval.update !== null) {
          await tx.execute(
            sql`SELECT app.airdrop_add_update(${id}::uuid, ${proposal.postedAt.toISOString()}::timestamptz,
                                              ${approval.update}, ${proposal.postUrl})`,
          );
        }
        const decided = await tx.execute<{ ok: boolean }>(
          sql`SELECT app.airdrop_decide_proposal(${proposalId}::uuid, 'approved', ${id}::uuid) AS ok`,
        );
        // Decided by another request meanwhile: nothing of this one is kept.
        if (decided.rows[0]?.ok !== true) throw new NotFoundError('Proposal not found');
        return id;
      });
    } catch (error) {
      if (databaseError(error)?.code === UNIQUE_VIOLATION) throw new AirdropExistsError();
      throw error;
    }
  }

  dismiss(userId: string, proposalId: string): Promise<boolean> {
    return withUser(this.#db, userId, async (tx) => {
      const { rows } = await tx.execute<{ ok: boolean }>(
        sql`SELECT app.airdrop_decide_proposal(${proposalId}::uuid, 'dismissed', NULL) AS ok`,
      );
      return rows[0]?.ok === true;
    });
  }

  /** Stores a pasted post for the model; false when the caller may not. */
  addPost(userId: string, text: string, url: string | null): Promise<boolean> {
    return withUser(this.#db, userId, async (tx) => {
      const { rows } = await tx.execute<{ id: number | null }>(sql`SELECT app.airdrop_add_post(${text}, ${url}) AS id`);
      return rows[0]?.id !== null && rows[0]?.id !== undefined;
    });
  }
}
