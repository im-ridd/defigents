import { databaseError, schema, withUser, type Database, type Transaction } from '@defigents/db';
import { and, asc, count, eq, inArray, isNull, sql } from 'drizzle-orm';
import { AirdropExistsError, NotFoundError } from '../errors.ts';
import type { CardRecord } from './airdrop-repository.ts';

const { airdropPosts, airdropProjects, airdropProposals } = schema;

const UNIQUE_VIOLATION = '23505';
/** Open proposals read at most: all of them are needed to group them by project. */
const PROPOSALS_READ = 2000;

/** An open proposal with its post, without the post's text. */
export interface ProposalRow {
  readonly id: string;
  readonly name: string;
  readonly projectId: string | null;
  readonly project: unknown;
  readonly source: string;
  readonly postId: number;
  readonly replyTo: number | null;
  readonly kind: string | null;
  readonly summary: string | null;
  readonly postedAt: Date;
}

export interface CardRow {
  readonly id: string;
  readonly name: string;
  readonly links: string[];
}

export interface InboxRead {
  /** Oldest post first. */
  readonly proposals: readonly ProposalRow[];
  readonly cards: readonly CardRow[];
  readonly pendingPosts: number;
  readonly failedPosts: number;
}

export interface PostText {
  readonly id: string;
  readonly postText: string;
  readonly postUrl: string | null;
}

export interface Approval {
  readonly projectId: string | null;
  readonly card: CardRecord;
  /** The proposals approved with the card, each with its timeline line. */
  readonly proposals: readonly { readonly id: string; readonly update: string | null }[];
}

const postJoin = and(
  eq(airdropPosts.source, airdropProposals.source),
  eq(airdropPosts.postId, airdropProposals.postId),
);

async function postsIn(tx: Transaction, state: 'pending' | 'failed'): Promise<number> {
  const [row] = await tx.select({ n: count() }).from(airdropPosts).where(eq(airdropPosts.state, state));
  return row?.n ?? 0;
}

/** The open proposals among those given, with the date and link of their post. */
function openOnes(tx: Transaction, ids: readonly string[]) {
  return tx
    .select({ id: airdropProposals.id, postedAt: airdropPosts.postedAt, postUrl: airdropPosts.url })
    .from(airdropProposals)
    .innerJoin(airdropPosts, postJoin)
    .where(and(inArray(airdropProposals.id, [...ids]), eq(airdropProposals.state, 'open')));
}

async function decide(tx: Transaction, id: string, state: 'approved' | 'dismissed', card: string | null) {
  const decided = await tx.execute<{ ok: boolean }>(
    sql`SELECT app.airdrop_decide_proposal(${id}::uuid, ${state}, ${card}::uuid) AS ok`,
  );
  // Decided by another request meanwhile: nothing of this one is kept.
  if (decided.rows[0]?.ok !== true) throw new NotFoundError('Proposal not found');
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
        .select({
          id: airdropProposals.id,
          name: airdropProposals.name,
          projectId: airdropProposals.projectId,
          project: airdropProposals.project,
          source: airdropProposals.source,
          postId: airdropProposals.postId,
          replyTo: airdropPosts.replyTo,
          kind: airdropPosts.kind,
          summary: airdropPosts.summary,
          postedAt: airdropPosts.postedAt,
        })
        .from(airdropProposals)
        .innerJoin(airdropPosts, postJoin)
        // The signals of the radar's candidates are not reviewed here (A8c).
        .where(and(eq(airdropProposals.state, 'open'), isNull(airdropProposals.candidateId)))
        .orderBy(asc(airdropPosts.postedAt), asc(airdropProposals.createdAt))
        .limit(PROPOSALS_READ);
      const cards = await tx
        .select({ id: airdropProjects.id, name: airdropProjects.name, links: airdropProjects.links })
        .from(airdropProjects);
      return {
        proposals,
        cards: cards.map((card) => ({ id: card.id, name: card.name, links: card.links.map((link) => link.url) })),
        pendingPosts: await postsIn(tx, 'pending'),
        failedPosts: await postsIn(tx, 'failed'),
      };
    });
  }

  /** The text and link of the posts of the proposals given. */
  postTexts(userId: string, ids: readonly string[]): Promise<PostText[]> {
    return withUser(this.#db, userId, (tx) =>
      tx
        .select({ id: airdropProposals.id, postText: airdropPosts.text, postUrl: airdropPosts.url })
        .from(airdropProposals)
        .innerJoin(airdropPosts, postJoin)
        .where(inArray(airdropProposals.id, [...ids])),
    );
  }

  /**
   * Saves the card (new, or replacing one), adds a timeline line for each proposal that has one,
   * dated and linked to its post, and closes the proposals, all together. The card's id; undefined
   * when a proposal is no longer open, the card does not exist or the caller may not.
   */
  async approve(userId: string, approval: Approval): Promise<string | undefined> {
    try {
      return await withUser(this.#db, userId, async (tx) => {
        const open = new Map(
          (
            await openOnes(
              tx,
              approval.proposals.map((p) => p.id),
            )
          ).map((row) => [row.id, row]),
        );
        if (open.size !== approval.proposals.length) return undefined;
        const saved = await tx.execute<{ id: string | null }>(
          sql`SELECT app.airdrop_save(${approval.projectId}::uuid, ${JSON.stringify(approval.card)}::jsonb) AS id`,
        );
        const id = saved.rows[0]?.id ?? undefined;
        if (id === undefined) return undefined;
        for (const { id: proposalId, update } of approval.proposals) {
          const post = open.get(proposalId);
          if (update !== null && post) {
            await tx.execute(
              sql`SELECT app.airdrop_add_update(${id}::uuid, ${post.postedAt.toISOString()}::timestamptz,
                                                ${update}, ${post.postUrl})`,
            );
          }
          await decide(tx, proposalId, 'approved', id);
        }
        return id;
      });
    } catch (error) {
      if (databaseError(error)?.code === UNIQUE_VIOLATION) throw new AirdropExistsError();
      throw error;
    }
  }

  /** Dismisses the proposals given, all or none: throws NotFoundError when one is not open. */
  dismiss(userId: string, ids: readonly string[]): Promise<void> {
    return withUser(this.#db, userId, async (tx) => {
      for (const id of new Set(ids)) await decide(tx, id, 'dismissed', null);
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
