import type {
  AirdropCardBody,
  AirdropCardResponse,
  AirdropCategory,
  AirdropCost,
  AirdropStatus,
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
