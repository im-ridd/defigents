import { matchingCard, nameKey, projectKey, siteName, type CardRef } from './identity.ts';
import type { ExtractedProject, PostExtraction, ReadProject } from './model.ts';

/**
 * What a post proposes for one project: news about a card already there, or a signal about a project
 * of the radar (A8c, ADR 0038), a candidate already there or a new one.
 */
export interface ProposalDraft {
  /** The card it updates; null for a signal of the radar. */
  readonly projectId: string | null;
  /** The candidate it is a signal of; null for a new candidate (and for news about a card). */
  readonly candidateId: string | null;
  readonly project: ExtractedProject;
}

/** What the reading of a post knows besides the model's answer. */
export interface ReadingContext {
  /** The post's text. */
  readonly text: string;
  readonly postedAt: Date;
  /** When it is read: an old post about a claim is history. */
  readonly now: Date;
  readonly cards: readonly CardRef[];
  /** The radar's candidates that are not cards yet (A8c): a project keeps one, post after post. */
  readonly candidates: readonly CardRef[];
  /** The cards of the posts it answers or links to: the author updates a post that way. */
  readonly answeredCards: readonly string[];
}

/** Kinds of post that never carry airdrop news, whatever the model listed. */
const NO_NEWS = new Set(['market_or_trading', 'other']);

/** A claim or a TGE older than this, on a project with no card, is history: nothing left to farm. */
export const STALE_EVENT_MS = 30 * 86_400_000;
/** A post naming this many projects is a roundup: it brings news to cards, never makes one. */
export const ROUNDUP_PROJECTS = 3;
/** A name shorter than this is looked for as whole words ("RE" must not match "rewards"). */
const WHOLE_WORDS_BELOW = 5;
/** Words a name may span in the text ("True North"). */
const NAME_WORDS = 3;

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

/** The project as stored: what the post says, without what it is to the reader. */
function extracted(project: ReadProject): ExtractedProject {
  const { name, ticker, category, chains, status, raisedUsd, backers, cost, tasks, deadlines, links, why } = project;
  return { name, ticker, category, chains, status, raisedUsd, backers, cost, tasks, deadlines, links, why };
}

/**
 * Only the links the post really has: a model may complete or invent one, and a wrong link on a
 * card could lead to a phishing site.
 */
export function groundedProject<P extends ExtractedProject>(project: P, postText: string): P {
  return { ...project, links: project.links.filter((link) => postText.includes(link)) };
}

/** A text as names are looked for in it: its words, and all of them glued together. */
class Words {
  readonly #words: string[];
  readonly #glued: string;

  constructor(text: string) {
    this.#words = text
      .toLowerCase()
      .split(/[^\p{L}\p{N}]+/u)
      .filter((word) => word !== '');
    this.#glued = this.#words.join('');
  }

  /** Whether the text has the name: anywhere when long enough, else as whole words. */
  has(key: string): boolean {
    if (key === '') return false;
    if (key.length >= WHOLE_WORDS_BELOW) return this.#glued.includes(key);
    return this.#words.some((_, start) => this.#spans(start, key));
  }

  /** Whether some words from `start` on, glued, are the name. */
  #spans(start: number, key: string): boolean {
    let joined = '';
    for (let i = start; i < Math.min(start + NAME_WORDS, this.#words.length); i++) {
      joined += this.#words[i] ?? '';
      if (joined === key) return true;
    }
    return false;
  }
}

/**
 * Whether the post names the project (A7): by its name, its ticker, the site of one of its links, or
 * the name of the card it matched. A model told about the cards may give a card's name to a post
 * about something else.
 */
export function namedIn(text: string, project: ExtractedProject, card: CardRef | null = null): boolean {
  const words = new Words(text);
  const full = nameKey(project.name);
  const sites = project.links.flatMap((link) => {
    const site = siteName(link);
    return site !== null && full.includes(site) ? [site] : [];
  });
  const keys = [projectKey(project.name), full, nameKey(project.ticker ?? ''), ...sites];
  if (card) keys.push(projectKey(card.name));
  return keys.some((key) => words.has(key));
}

/** A claim or a TGE long past, for a project that has no card: history, not something to do. */
function isStale(project: ExtractedProject, extraction: PostExtraction, context: ReadingContext): boolean {
  const event = extraction.kind === 'claim_or_tge' || project.status === 'claim' || project.status === 'ended';
  return event && context.now.getTime() - context.postedAt.getTime() > STALE_EVENT_MS;
}

interface Reading {
  readonly extraction: PostExtraction;
  readonly context: ReadingContext;
  /** The one card the post answers, if one. */
  readonly answered: string | undefined;
  /** The post names a single project. */
  readonly single: boolean;
  readonly roundup: boolean;
}

const cardNews = (projectId: string, project: ExtractedProject): ProposalDraft => ({
  projectId,
  candidateId: null,
  project,
});

/** The proposal of one project of the post, if it makes one. */
function draftOf(project: ReadProject, reading: Reading): ProposalDraft | undefined {
  const { context, answered, single } = reading;
  const grounded = groundedProject(project, context.text);
  const card = matchingCard(grounded, context.cards);
  const stored = extracted(grounded);
  if (!namedIn(context.text, grounded, card)) {
    // Not named: only a reply about one project is about the card it answers.
    return single && answered !== undefined ? cardNews(answered, stored) : undefined;
  }
  if (card) return cardNews(card.id, stored);
  if (single && answered !== undefined) return cardNews(answered, stored);
  const candidate = matchingCard(grounded, context.candidates);
  if (candidate) return { projectId: null, candidateId: candidate.id, project: stored };
  const newOne = project.role === 'opportunity' && !reading.roundup && !isStale(project, reading.extraction, context);
  return newOne ? { projectId: null, candidateId: null, project: stored } : undefined;
}

/**
 * The proposals of a post (A2, made stricter in A7, the radar since A8c), one per project it names
 * (the same project named twice counts once), what is not an airdrop left out:
 * - a project that is a card (same name, or a name and site of its own: see matchingCard) gets news;
 * - a project that is a candidate of the radar gets a signal, whatever the post says of it;
 * - a new candidate only for an opportunity (something to do now) named in the post, not in a
 *   roundup, and not a claim or TGE long past;
 * - a reply naming one project, or none, is news about the one card the answered post is about,
 *   even when the name is written differently.
 */
export function proposalsOf(extraction: PostExtraction, context: ReadingContext): ProposalDraft[] {
  if (NO_NEWS.has(extraction.kind)) return [];
  const answered = context.answeredCards.length === 1 ? context.answeredCards[0] : undefined;
  if (extraction.projects.length === 0) {
    const card = context.cards.find((c) => c.id === answered);
    return card ? [cardNews(card.id, bareProject(card.name))] : [];
  }
  const projects = [...new Map(extraction.projects.map((p) => [projectKey(p.name), p])).values()].filter(
    (p) => projectKey(p.name) !== '' && p.role !== 'not_an_airdrop',
  );
  const reading: Reading = {
    extraction,
    context,
    answered,
    single: projects.length === 1,
    roundup: projects.length >= ROUNDUP_PROJECTS,
  };
  return projects.flatMap((project) => draftOf(project, reading) ?? []);
}
