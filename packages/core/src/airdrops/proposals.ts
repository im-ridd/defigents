import type { ExtractedProject, PostExtraction } from './model.ts';

/** A card of the catalog, as the proposals need it. */
export interface CardRef {
  readonly id: string;
  readonly name: string;
}

/** What a post proposes for one project: a new card, or news about a card already there. */
export interface ProposalDraft {
  /** The card it updates; null for a new card. */
  readonly projectId: string | null;
  readonly project: ExtractedProject;
}

/** Kinds of post that never carry airdrop news, whatever the model listed. */
const NO_NEWS = new Set(['market_or_trading', 'other']);

/** A name compared without case, spaces or punctuation: "Hyper Lend" and "hyperlend." are one project. */
export function nameKey(name: string): string {
  return name.toLowerCase().replaceAll(/[^\p{L}\p{N}]/gu, '');
}

/** A project with nothing but its name: a reply that only says "snapshot taken". */
function bareProject(name: string): ExtractedProject {
  return {
    name,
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

/**
 * Only the links the post really has: a model may complete or invent one, and a wrong link on a
 * card could lead to a phishing site.
 */
export function groundedProject(project: ExtractedProject, postText: string): ExtractedProject {
  return { ...project, links: project.links.filter((link) => postText.includes(link)) };
}

/**
 * The proposals of a post, one per project it talks about (the same project named twice counts
 * once). A project whose name matches a card updates it. The channel's author updates a post by
 * replying to it: a reply naming one project, or none, updates the one card the answered post is
 * about even when the name is written differently.
 */
export function proposalsOf(
  extraction: PostExtraction,
  postText: string,
  cards: readonly CardRef[],
  answeredCards: readonly string[],
): ProposalDraft[] {
  if (NO_NEWS.has(extraction.kind)) return [];
  const byKey = new Map(cards.map((card) => [nameKey(card.name), card.id]));
  const answered = answeredCards.length === 1 ? answeredCards[0] : undefined;
  const projects = [...new Map(extraction.projects.map((p) => [nameKey(p.name), p])).values()].filter(
    (p) => nameKey(p.name) !== '',
  );
  if (projects.length === 0) {
    const card = cards.find((c) => c.id === answered);
    return card ? [{ projectId: card.id, project: bareProject(card.name) }] : [];
  }
  return projects.map((project) => ({
    projectId: byKey.get(nameKey(project.name)) ?? (projects.length === 1 ? (answered ?? null) : null),
    project: groundedProject(project, postText),
  }));
}
