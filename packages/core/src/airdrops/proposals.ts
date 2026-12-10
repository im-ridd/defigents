import { matchingCard, projectKey, type CardRef } from './identity.ts';
import type { ExtractedProject, PostExtraction } from './model.ts';

/** What a post proposes for one project: a new card, or news about a card already there. */
export interface ProposalDraft {
  /** The card it updates; null for a new card. */
  readonly projectId: string | null;
  readonly project: ExtractedProject;
}

/** Kinds of post that never carry airdrop news, whatever the model listed. */
const NO_NEWS = new Set(['market_or_trading', 'other']);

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
 * once). A project that is a card (same name, or a name and site of its own: see matchingCard)
 * updates it. The channel's author updates a post by replying to it: a reply naming one project,
 * or none, updates the one card the answered post is about even when the name is written
 * differently.
 */
export function proposalsOf(
  extraction: PostExtraction,
  postText: string,
  cards: readonly CardRef[],
  answeredCards: readonly string[],
): ProposalDraft[] {
  if (NO_NEWS.has(extraction.kind)) return [];
  const answered = answeredCards.length === 1 ? answeredCards[0] : undefined;
  const projects = [...new Map(extraction.projects.map((p) => [projectKey(p.name), p])).values()].filter(
    (p) => projectKey(p.name) !== '',
  );
  if (projects.length === 0) {
    const card = cards.find((c) => c.id === answered);
    return card ? [{ projectId: card.id, project: bareProject(card.name) }] : [];
  }
  return projects.map((project) => {
    const grounded = groundedProject(project, postText);
    return {
      projectId: matchingCard(grounded, cards)?.id ?? (projects.length === 1 ? (answered ?? null) : null),
      project: grounded,
    };
  });
}
