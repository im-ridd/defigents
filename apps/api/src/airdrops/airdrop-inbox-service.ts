import {
  postKind,
  proposedProject,
  type AirdropApproveBody,
  type AirdropPostBody,
  type AirdropProposalResponse,
  type AirdropProposalsResponse,
  type AirdropProposalSummary,
  type PostKind,
  type ProposedProject,
} from '@defigents/api-contract';
import { nameKey } from '@defigents/core';
import type { SessionContext } from '../auth/session.ts';
import { NotFoundError } from '../errors.ts';
import type { AirdropInboxRepository, ProposalRow } from './airdrop-inbox-repository.ts';
import { cardRecord } from './airdrop-service.ts';

export interface AirdropInboxDeps {
  readonly inbox: AirdropInboxRepository;
  /** Whether the account is the platform's own (ADR 0031). */
  readonly isCurator: (userId: string) => Promise<boolean>;
  /** Asks the worker to read the pending posts now; absent = next round (every 30 minutes). */
  readonly readPosts?: (() => Promise<void>) | undefined;
  /** Asks the worker to read the cards' facts now (A3); absent = next round (every 6 hours). */
  readonly refreshFacts?: (() => Promise<void>) | undefined;
}

interface CardName {
  readonly id: string;
  readonly name: string;
}

/** The card a proposal goes to: the one the worker matched, else one created since with its name. */
function matchedCard(row: Pick<ProposalRow, 'projectId' | 'name'>, cards: readonly CardName[]): CardName | undefined {
  if (row.projectId !== null) return cards.find((c) => c.id === row.projectId);
  const key = nameKey(row.name);
  return cards.find((c) => nameKey(c.name) === key);
}

function kindOf(kind: string | null): PostKind | null {
  const parsed = postKind.safeParse(kind);
  return parsed.success ? parsed.data : null;
}

/** The project the worker stored; a bare one with the proposal's name if it no longer fits. */
function projectOf(row: ProposalRow): ProposedProject {
  const parsed = proposedProject.safeParse(row.project);
  if (parsed.success) return parsed.data;
  return {
    name: row.name,
    ticker: null,
    category: 'other',
    chains: [],
    status: null,
    raisedUsd: null,
    backers: [],
    cost: null,
    tasks: [],
    deadlines: [],
    links: [],
    why: '',
  };
}

function summaryOf(row: Omit<ProposalRow, 'project' | 'postText' | 'postUrl'>, cards: readonly CardName[]) {
  const card = matchedCard(row, cards);
  return {
    id: row.id,
    name: row.name,
    projectId: card?.id ?? null,
    projectName: card?.name ?? null,
    kind: kindOf(row.kind),
    summary: row.summary,
    postedAt: row.postedAt.toISOString(),
    source: row.source,
  } satisfies AirdropProposalSummary;
}

/**
 * The airdrop inbox (Fase 2 A2, ADR 0037): the proposals of the language model for the platform's
 * own account to approve (as they are or corrected), or dismiss; and posts pasted by hand, read by
 * the same model. Anyone else finds nothing.
 */
export class AirdropInboxService {
  readonly #deps: AirdropInboxDeps;

  constructor(deps: AirdropInboxDeps) {
    this.#deps = deps;
  }

  async #curator(session: SessionContext): Promise<string> {
    if (!(await this.#deps.isCurator(session.userId))) throw new NotFoundError('Not found');
    return session.userId;
  }

  async list(session: SessionContext): Promise<AirdropProposalsResponse> {
    const read = await this.#deps.inbox.inbox(await this.#curator(session));
    return {
      proposals: read.proposals.map((row) => summaryOf(row, read.cards)),
      pendingPosts: read.pendingPosts,
      failedPosts: read.failedPosts,
    };
  }

  async proposal(session: SessionContext, proposalId: string): Promise<AirdropProposalResponse> {
    const read = await this.#deps.inbox.proposal(await this.#curator(session), proposalId);
    if (!read) throw new NotFoundError('Proposal not found');
    const { proposal, cards } = read;
    return {
      ...summaryOf(proposal, cards),
      project: projectOf(proposal),
      postText: proposal.postText,
      postUrl: proposal.postUrl,
    };
  }

  async approve(session: SessionContext, proposalId: string, body: AirdropApproveBody): Promise<{ id: string }> {
    const userId = await this.#curator(session);
    const id = await this.#deps.inbox.approve(userId, proposalId, {
      projectId: body.projectId,
      card: cardRecord(body.card),
      update: body.update,
    });
    if (id === undefined) throw new NotFoundError('Proposal not found');
    await this.#deps.refreshFacts?.();
    return { id };
  }

  async dismiss(session: SessionContext, proposalId: string): Promise<void> {
    const userId = await this.#curator(session);
    if (!(await this.#deps.inbox.dismiss(userId, proposalId))) throw new NotFoundError('Proposal not found');
  }

  /** Stores a pasted post and asks the worker to read it now. */
  async addPost(session: SessionContext, body: AirdropPostBody): Promise<void> {
    const userId = await this.#curator(session);
    if (!(await this.#deps.inbox.addPost(userId, body.text, body.url))) throw new NotFoundError('Not found');
    await this.#deps.readPosts?.();
  }
}
