import {
  postKind,
  proposedProject,
  type AirdropApproveBody,
  type AirdropDismissBody,
  type AirdropPostBody,
  type AirdropProposalGroupResponse,
  type AirdropProposalGroupSummary,
  type AirdropProposalsResponse,
  type PostKind,
  type ProposedProject,
} from '@defigents/api-contract';
import { groupProposals, similarNames } from '@defigents/core';
import type { SessionContext } from '../auth/session.ts';
import { NotFoundError } from '../errors.ts';
import type { AirdropInboxRepository, CardRow, InboxRead, ProposalRow } from './airdrop-inbox-repository.ts';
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

/** The source of the posts the operator pastes. */
export const MANUAL_SOURCE = 'manual';

export function kindOf(kind: string | null): PostKind | null {
  const parsed = postKind.safeParse(kind);
  return parsed.success ? parsed.data : null;
}

/** The project the worker stored; a bare one with the proposal's name if it no longer fits. */
export function projectOf(row: Pick<ProposalRow, 'name' | 'project'>): ProposedProject {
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

interface Proposal extends ProposalRow {
  readonly parsed: ProposedProject;
  readonly links: readonly string[];
}

interface Group {
  readonly card: CardRow | null;
  /** Oldest post first. */
  readonly items: readonly Proposal[];
}

/** The open proposals grouped by project (see groupProposals in core). */
function groupsOf(read: InboxRead): Group[] {
  const items = read.proposals.map((row) => {
    const parsed = projectOf(row);
    return { ...row, parsed, links: parsed.links };
  });
  const cards = new Map(read.cards.map((card) => [card.id, card]));
  return groupProposals(items, read.cards).map((group) => ({
    card: group.cardId === null ? null : (cards.get(group.cardId) ?? null),
    items: group.items,
  }));
}

/** A group's name: its card's, else the one its posts use most (the first of those on a tie). */
function nameOf(group: Group): string {
  if (group.card) return group.card.name;
  const counts = new Map<string, number>();
  for (const item of group.items) counts.set(item.name, (counts.get(item.name) ?? 0) + 1);
  let best = group.items[0]?.name ?? '';
  for (const [name, n] of counts) if (n > (counts.get(best) ?? 0)) best = name;
  return best;
}

function endsOf(group: Group): { first: Proposal; last: Proposal } {
  const first = group.items[0];
  const last = group.items.at(-1);
  // groupProposals never returns an empty group.
  if (!first || !last) throw new Error('Empty proposal group');
  return { first, last };
}

/** The names a group goes by: its posts' names, each once. */
const namesOf = (group: Group): string[] => [...new Set(group.items.map((item) => item.name))];

/** Whether a name looks like one of the group's (similarNames). */
const looksLike = (group: Group, name: string): boolean => namesOf(group).some((own) => similarNames(own, name));

/** The cards, other than its own, that a new group's posts may be about. */
function similarCards(group: Group, cards: readonly CardRow[]): CardRow[] {
  if (group.card) return [];
  return cards.filter((card) => looksLike(group, card.name));
}

/** A card or another group whose name looks like the group's, for the inbox's hint. */
function similarTo(group: Group, groups: readonly Group[], cards: readonly CardRow[]): string | null {
  const card = similarCards(group, cards)[0];
  if (card) return card.name;
  const other = groups.find((g) => g !== group && g.card === null && namesOf(g).some((name) => looksLike(group, name)));
  return other ? nameOf(other) : null;
}

function summaryOf(group: Group, similar: string | null): AirdropProposalGroupSummary {
  const { first, last } = endsOf(group);
  return {
    id: first.id,
    name: nameOf(group),
    projectId: group.card?.id ?? null,
    projectName: group.card?.name ?? null,
    posts: group.items.length,
    kind: kindOf(last.kind),
    summary: last.summary,
    status: group.items.findLast((item) => item.parsed.status !== null)?.parsed.status ?? null,
    firstPostedAt: first.postedAt.toISOString(),
    lastPostedAt: last.postedAt.toISOString(),
    pasted: group.items.some((item) => item.source === MANUAL_SOURCE),
    similarTo: similar,
  };
}

/** The ids of a decision, each once; the one in the address must be among them. */
function decided(proposalId: string, ids: readonly string[]): string[] {
  const unique = [...new Set(ids)];
  if (!unique.includes(proposalId)) throw new NotFoundError('Proposal not found');
  return unique;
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
    const all = groupsOf(read);
    const groups = all
      .map((group) => summaryOf(group, similarTo(group, all, read.cards)))
      .sort((a, b) => b.lastPostedAt.localeCompare(a.lastPostedAt));
    return { groups, pendingPosts: read.pendingPosts, failedPosts: read.failedPosts };
  }

  /** The group of open proposals a proposal belongs to, with their posts. */
  async group(session: SessionContext, proposalId: string): Promise<AirdropProposalGroupResponse> {
    const userId = await this.#curator(session);
    const read = await this.#deps.inbox.inbox(userId);
    const group = groupsOf(read).find((g) => g.items.some((item) => item.id === proposalId));
    if (!group) throw new NotFoundError('Proposal not found');
    const posts = await this.#deps.inbox.postTexts(
      userId,
      group.items.map((item) => item.id),
    );
    const texts = new Map(posts.map((post) => [post.id, post]));
    return {
      id: endsOf(group).first.id,
      name: nameOf(group),
      projectId: group.card?.id ?? null,
      projectName: group.card?.name ?? null,
      proposals: group.items.map((item) => ({
        id: item.id,
        kind: kindOf(item.kind),
        summary: item.summary,
        postedAt: item.postedAt.toISOString(),
        source: item.source,
        project: item.parsed,
        postText: texts.get(item.id)?.postText ?? '',
        postUrl: texts.get(item.id)?.postUrl ?? null,
      })),
      similarCards: similarCards(group, read.cards).map((card) => ({ id: card.id, name: card.name })),
    };
  }

  /** Saves the card with the proposals reviewed together, each with its timeline line. */
  async approve(session: SessionContext, proposalId: string, body: AirdropApproveBody): Promise<{ id: string }> {
    const userId = await this.#curator(session);
    const ids = decided(
      proposalId,
      body.proposals.map((p) => p.id),
    );
    const updates = new Map(body.proposals.map((p) => [p.id, p.update]));
    const id = await this.#deps.inbox.approve(userId, {
      projectId: body.projectId,
      card: cardRecord(body.card),
      proposals: ids.map((each) => ({ id: each, update: updates.get(each) ?? null })),
    });
    if (id === undefined) throw new NotFoundError('Proposal not found');
    await this.#deps.refreshFacts?.();
    return { id };
  }

  /** Dismisses the proposals reviewed together, all or none. */
  async dismiss(session: SessionContext, proposalId: string, body: AirdropDismissBody): Promise<void> {
    const userId = await this.#curator(session);
    await this.#deps.inbox.dismiss(userId, decided(proposalId, body.ids));
  }

  /** Stores a pasted post and asks the worker to read it now. */
  async addPost(session: SessionContext, body: AirdropPostBody): Promise<void> {
    const userId = await this.#curator(session);
    if (!(await this.#deps.inbox.addPost(userId, body.text, body.url))) throw new NotFoundError('Not found');
    await this.#deps.readPosts?.();
  }
}
