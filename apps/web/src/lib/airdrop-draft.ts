import type {
  AirdropCardBody,
  AirdropCardResponse,
  AirdropCategory,
  AirdropCost,
  AirdropStatus,
  ProposedProject,
  TaskRepeat,
} from '@defigents/api-contract';
import { parseUsd, splitList } from './airdrops.ts';

/** A card being written by the curator: every field as typed. */
export interface CardDraft {
  name: string;
  ticker: string;
  category: AirdropCategory;
  status: AirdropStatus;
  cost: AirdropCost | '';
  /** Comma separated. */
  chains: string;
  /** "12.5M", "$3,000,000". */
  raised: string;
  /** Comma separated. */
  backers: string;
  why: string;
  sourceUrl: string;
  links: { label: string; url: string }[];
  deadlines: { what: string; date: string }[];
  tasks: { id?: string; title: string; url: string; repeat: TaskRepeat }[];
}

export const EMPTY_DRAFT: CardDraft = {
  name: '',
  ticker: '',
  category: 'perp_dex',
  status: 'farming',
  cost: '',
  chains: '',
  raised: '',
  backers: '',
  why: '',
  sourceUrl: '',
  links: [],
  deadlines: [],
  tasks: [],
};

/** The draft of a card already saved. */
export function draftOf(card: AirdropCardResponse): CardDraft {
  return {
    name: card.name,
    ticker: card.ticker ?? '',
    category: card.category,
    status: card.status,
    cost: card.cost ?? '',
    chains: card.chains.join(', '),
    raised: card.raisedUsd ?? '',
    backers: card.backers.join(', '),
    why: card.why,
    sourceUrl: card.sourceUrl ?? '',
    links: card.links.map((l) => ({ ...l })),
    deadlines: card.deadlines.map((d) => ({ ...d })),
    tasks: card.taskList.map((t) => ({ id: t.id, title: t.title, url: t.url ?? '', repeat: t.repeat })),
  };
}

const orNull = (text: string): string | null => (text.trim() === '' ? null : text.trim());

/** The card to save, or what is wrong with the draft. */
export interface DraftCheck {
  readonly body: AirdropCardBody | null;
  readonly error: string | null;
}

const refused = (error: string): DraftCheck => ({ body: null, error });

/** The card to save, or what is wrong with the draft. Rows left empty are dropped. */
export function bodyOf(draft: CardDraft): DraftCheck {
  if (draft.name.trim() === '') return refused('The card needs a name.');
  const raisedUsd = draft.raised.trim() === '' ? null : parseUsd(draft.raised);
  if (raisedUsd === null && draft.raised.trim() !== '') {
    return refused('Funds raised: write an amount like 12.5M or 3000000.');
  }
  return { error: null, body: cardBody(draft, raisedUsd) };
}

function cardBody(draft: CardDraft, raisedUsd: string | null): AirdropCardBody {
  return {
    name: draft.name.trim(),
    ticker: orNull(draft.ticker.replace(/^\$/, '')),
    category: draft.category,
    status: draft.status,
    chains: splitList(draft.chains),
    raisedUsd,
    backers: splitList(draft.backers),
    cost: draft.cost === '' ? null : draft.cost,
    why: draft.why.trim(),
    links: draft.links
      .filter((l) => l.url.trim() !== '')
      .map((l) => ({ label: l.label.trim() === '' ? 'Link' : l.label.trim(), url: l.url.trim() })),
    deadlines: draft.deadlines
      .filter((d) => d.what.trim() !== '' && d.date !== '')
      .map((d) => ({ what: d.what.trim(), date: d.date })),
    sourceUrl: orNull(draft.sourceUrl),
    tasks: draft.tasks
      .filter((t) => t.title.trim() !== '')
      .map((t) => ({
        ...(t.id === undefined ? {} : { id: t.id }),
        title: t.title.trim(),
        url: orNull(t.url),
        repeat: t.repeat,
      })),
  };
}

/** The items of `extra` not already in `list`, compared by `key`. */
function missing<T, U>(list: readonly T[], extra: readonly U[], key: (item: T | U) => string): U[] {
  const known = new Set(list.map(key));
  return extra.filter((item) => !known.has(key(item)));
}

/** A comma separated list with the names it lacks added. */
function joinNew(text: string, names: readonly string[]): string {
  const current = splitList(text);
  return [...current, ...missing(current, names, (name) => name.toLowerCase())].join(', ');
}

/** A link's label: its site (`app.example.com`). */
export function linkLabel(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '').slice(0, 60);
  } catch {
    return 'Link';
  }
}

/**
 * A card's draft with what a post adds (A2): the post fills what the card lacks and adds the
 * chains, backers, links, deadlines and tasks it does not have; its status, being news, replaces
 * the card's. On an empty draft it is the post's project as a new card.
 */
export function withProposal(draft: CardDraft, project: ProposedProject): CardDraft {
  const isNew = draft.name.trim() === '';
  const lower = (text: string): string => text.trim().toLowerCase();
  const newTasks = missing(draft.tasks, project.tasks, (t) => lower(typeof t === 'string' ? t : t.title));
  const newLinks = missing(draft.links, project.links, (l) => (typeof l === 'string' ? l : l.url));
  return {
    ...draft,
    name: isNew ? project.name : draft.name,
    ticker: draft.ticker === '' ? (project.ticker ?? '') : draft.ticker,
    category: isNew ? project.category : draft.category,
    status: project.status ?? draft.status,
    cost: draft.cost === '' ? (project.cost ?? '') : draft.cost,
    chains: joinNew(draft.chains, project.chains),
    raised: draft.raised === '' ? (project.raisedUsd ?? '') : draft.raised,
    backers: joinNew(draft.backers, project.backers),
    why: draft.why === '' ? project.why : draft.why,
    links: [...draft.links, ...newLinks.map((url) => ({ label: linkLabel(url), url }))],
    deadlines: [
      ...draft.deadlines,
      ...missing(draft.deadlines, project.deadlines, (d) => `${d.date} ${lower(d.what)}`),
    ],
    tasks: [...draft.tasks, ...newTasks.map((title) => ({ title, url: '', repeat: 'once' as const }))],
  };
}
