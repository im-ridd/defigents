import {
  contractAddress,
  type AirdropCardBody,
  type AirdropCardResponse,
  type AirdropCategory,
  type AirdropCost,
  type AirdropPointSource,
  type AirdropPriority,
  type AirdropRequirement,
  type AirdropStatus,
  type AirdropVenue,
  type LinkKind,
  type PlanCampaign,
  type ProposedProject,
  type TaskKind,
  type TaskRepeat,
  type TradingGoal,
} from '@defigents/api-contract';
import { parseUsd, splitList } from './airdrops.ts';

/** The volume of a trading task, as typed (Agents 6-2); without an amount the task has none. */
export interface GoalDraft {
  readonly volume: string;
  readonly everyDays: string;
  /** A day, or empty while no end is announced. */
  readonly until: string;
  readonly askedBy: TradingGoal['askedBy'];
  /** The campaign a points plan can make it for; empty when there is no plan. */
  readonly campaign: PlanCampaign | '';
  /** Why there is no plan. */
  readonly noPlan: string;
}

export const EMPTY_GOAL: GoalDraft = {
  volume: '',
  everyDays: '7',
  until: '',
  askedBy: 'campaign',
  campaign: '',
  noPlan: '',
};

export interface TaskDraft {
  readonly id?: string;
  readonly title: string;
  readonly url: string;
  readonly repeat: TaskRepeat;
  readonly kind: TaskKind;
  readonly trading: GoalDraft;
}

export const EMPTY_TASK: TaskDraft = { title: '', url: '', repeat: 'once', kind: 'other', trading: EMPTY_GOAL };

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
  /** DefiLlama id or page link; empty to look the project up by name. */
  defillama: string;
  /** CoinGecko id or page link of its token; empty when DefiLlama knows it. */
  coingecko: string;
  /** The project's contracts and programs, one per line (or their explorer pages). */
  contracts: string;
  /** The venue whose trading counts for it. */
  venue: AirdropVenue | '';
  /** The points program read by the wallets' addresses (A10). */
  pointsSource: AirdropPointSource | '';
  /** What the project is, in one line (A8). */
  tagline: string;
  priority: AirdropPriority | '';
  /** One per line. */
  risks: string;
  requirements: AirdropRequirement[];
  capital: string;
  timeNeeded: string;
  keyFacts: { label: string; value: string; sourceUrl: string; asOf: string }[];
  /** A day, or empty. */
  reviewedAt: string;
  /** Drafts are seen only by the curator. */
  published: boolean;
  /** Our referral (A9): its link (empty for none), code and what it gives. */
  referral: { url: string; code: string; benefit: string };
  links: { label: string; url: string; kind: LinkKind }[];
  deadlines: { what: string; date: string }[];
  tasks: TaskDraft[];
}

/** At most this many risks on a card. */
const MAX_RISKS = 10;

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
  defillama: '',
  coingecko: '',
  contracts: '',
  venue: '',
  pointsSource: '',
  tagline: '',
  priority: '',
  risks: '',
  requirements: [],
  capital: '',
  timeNeeded: '',
  keyFacts: [],
  reviewedAt: '',
  published: false,
  referral: { url: '', code: '', benefit: '' },
  links: [],
  deadlines: [],
  tasks: [],
};

const goalOf = (goal: TradingGoal | null): GoalDraft =>
  goal === null
    ? EMPTY_GOAL
    : {
        volume: goal.volumeUsd,
        everyDays: String(goal.everyDays),
        until: goal.until ?? '',
        askedBy: goal.askedBy,
        campaign: goal.campaign ?? '',
        noPlan: goal.noPlan ?? '',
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
    defillama: card.defillama ?? '',
    coingecko: card.coingecko ?? '',
    contracts: card.contracts.join('\n'),
    venue: card.venue ?? '',
    pointsSource: card.pointsSource ?? '',
    tagline: card.tagline ?? '',
    priority: card.priority ?? '',
    risks: card.risks.join('\n'),
    requirements: [...card.requirements],
    capital: card.capital ?? '',
    timeNeeded: card.timeNeeded ?? '',
    keyFacts: card.keyFacts.map((f) => ({ ...f, sourceUrl: f.sourceUrl ?? '', asOf: f.asOf ?? '' })),
    reviewedAt: card.reviewedAt ?? '',
    published: card.published,
    referral: {
      url: card.referral?.url ?? '',
      code: card.referral?.code ?? '',
      benefit: card.referral?.benefit ?? '',
    },
    links: card.links.map((l) => ({ ...l })),
    deadlines: card.deadlines.map((d) => ({ ...d })),
    tasks: card.taskList.map((t) => ({
      id: t.id,
      title: t.title,
      url: t.url ?? '',
      repeat: t.repeat,
      kind: t.kind,
      trading: goalOf(t.trading),
    })),
  };
}

/** The lines of a text, trimmed, without empty ones. */
const linesOf = (text: string): string[] =>
  text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '');

const orNull = (text: string): string | null => (text.trim() === '' ? null : text.trim());

/** The card to save, or what is wrong with the draft. */
export interface DraftCheck {
  readonly body: AirdropCardBody | null;
  readonly error: string | null;
}

const refused = (error: string): DraftCheck => ({ body: null, error });

const PROVIDER_ID = /^[a-z0-9][a-z0-9.-]{0,99}$/;

/** The path segment before the id in a page's link of each provider. */
const PAGE_SEGMENT = { defillama: 'protocol', coingecko: 'coins' } as const;

/**
 * A DefiLlama or CoinGecko id, typed or pasted as its page's link (`…/protocol/pacifica`,
 * `…/en/coins/hyperliquid`): '' when nothing was typed, null when it is not one.
 */
export function providerIdOf(text: string, provider: keyof typeof PAGE_SEGMENT): string | null {
  const typed = text.trim().toLowerCase();
  if (typed === '') return '';
  let id = typed;
  if (/^https?:\/\//.test(typed)) {
    const parts = URL.canParse(typed) ? new URL(typed).pathname.split('/').filter(Boolean) : [];
    const at = parts.indexOf(PAGE_SEGMENT[provider]);
    id = at === -1 ? '' : (parts[at + 1] ?? '');
  }
  return PROVIDER_ID.test(id) ? id : null;
}

interface Ids {
  readonly defillama: string | null;
  readonly coingecko: string | null;
  /** What is wrong with them, if anything. */
  readonly error: string | null;
}

const NO_IDS: Ids = { defillama: null, coingecko: null, error: null };

/** The card's DefiLlama and CoinGecko ids, or what is wrong with them. */
function idsOf(draft: CardDraft): Ids {
  const defillama = providerIdOf(draft.defillama, 'defillama');
  if (defillama === null) return { ...NO_IDS, error: 'DefiLlama: paste the project page or its id, like pacifica.' };
  const coingecko = providerIdOf(draft.coingecko, 'coingecko');
  if (coingecko === null) return { ...NO_IDS, error: 'CoinGecko: paste the coin page or its id, like hyperliquid.' };
  return {
    defillama: defillama === '' ? null : defillama,
    coingecko: coingecko === '' ? null : coingecko,
    error: null,
  };
}

/**
 * The contracts and programs written one per line (or comma separated), each as its address or
 * its explorer page (`…/address/0x…`, `…/account/…`): null when one is neither an EVM contract nor
 * a Solana program.
 */
export function contractsOf(text: string): string[] | null {
  const out: string[] = [];
  for (const typed of text.split(/[\n,]/).map((line) => line.trim())) {
    if (typed === '') continue;
    const address = URL.canParse(typed) ? (new URL(typed).pathname.split('/').findLast(Boolean) ?? '') : typed;
    const parsed = contractAddress.safeParse(address);
    if (!parsed.success) return null;
    if (!out.includes(parsed.data)) out.push(parsed.data);
  }
  return out;
}

const hasGoal = ({ kind, trading }: TaskDraft): boolean => kind === 'trading' && trading.volume.trim() !== '';

/** What is wrong with the volume of a task, if anything. */
function goalMistake(task: TaskDraft): string | null {
  if (!hasGoal(task)) return null;
  const { volume, everyDays, campaign, noPlan } = task.trading;
  const usd = parseUsd(volume);
  if (usd === null || Number(usd) <= 0) return `${task.title}: write the volume like 2000 or 2.5K.`;
  const days = Number(everyDays);
  if (!Number.isInteger(days) || days < 1 || days > 30) return `${task.title}: from 1 to 30 days between two rounds.`;
  if (campaign === '' && noPlan.trim() === '') return `${task.title}: say why a plan cannot make its volume.`;
  return null;
}

/** The volume of a task to save, already checked. */
function goalBody(task: TaskDraft): TradingGoal | null {
  if (!hasGoal(task)) return null;
  const { volume, everyDays, until, askedBy, campaign, noPlan } = task.trading;
  return {
    volumeUsd: parseUsd(volume) ?? volume,
    everyDays: Number(everyDays),
    until: until === '' ? null : until,
    askedBy,
    campaign: campaign === '' ? null : campaign,
    noPlan: campaign === '' ? noPlan.trim() : null,
  };
}

/** The card to save, or what is wrong with the draft. Rows left empty are dropped. */
export function bodyOf(draft: CardDraft): DraftCheck {
  if (draft.name.trim() === '') return refused('The card needs a name.');
  const raisedUsd = draft.raised.trim() === '' ? null : parseUsd(draft.raised);
  if (raisedUsd === null && draft.raised.trim() !== '') {
    return refused('Funds raised: write an amount like 12.5M or 3000000.');
  }
  const ids = idsOf(draft);
  if (ids.error !== null) return refused(ids.error);
  const contracts = contractsOf(draft.contracts);
  if (contracts === null) return refused('Contracts: one EVM contract (0x…) or Solana program per line.');
  if (linesOf(draft.risks).length > MAX_RISKS) return refused(`Risks: at most ${String(MAX_RISKS)} lines.`);
  const goalError = draft.tasks
    .filter((t) => t.title.trim() !== '')
    .map(goalMistake)
    .find((e) => e !== null);
  if (goalError !== undefined) return refused(goalError);
  return { error: null, body: cardBody(draft, raisedUsd, ids, contracts) };
}

function cardBody(draft: CardDraft, raisedUsd: string | null, ids: Ids, contracts: string[]): AirdropCardBody {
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
      .map((l) => ({ label: l.label.trim() === '' ? 'Link' : l.label.trim(), url: l.url.trim(), kind: l.kind })),
    deadlines: draft.deadlines
      .filter((d) => d.what.trim() !== '' && d.date !== '')
      .map((d) => ({ what: d.what.trim(), date: d.date })),
    sourceUrl: orNull(draft.sourceUrl),
    defillama: ids.defillama,
    coingecko: ids.coingecko,
    contracts,
    venue: draft.venue === '' ? null : draft.venue,
    pointsSource: draft.pointsSource === '' ? null : draft.pointsSource,
    ...judgementOf(draft),
    tasks: draft.tasks
      .filter((t) => t.title.trim() !== '')
      .map((t) => ({
        ...(t.id === undefined ? {} : { id: t.id }),
        title: t.title.trim(),
        url: orNull(t.url),
        repeat: t.repeat,
        kind: t.kind,
        trading: goalBody(t),
      })),
  };
}

/** The fields of the card written after a research (A8). */
function judgementOf(draft: CardDraft) {
  return {
    tagline: orNull(draft.tagline),
    priority: draft.priority === '' ? null : draft.priority,
    risks: linesOf(draft.risks),
    requirements: draft.requirements,
    capital: orNull(draft.capital),
    timeNeeded: orNull(draft.timeNeeded),
    keyFacts: draft.keyFacts
      .filter((f) => f.label.trim() !== '' && f.value.trim() !== '')
      .map((f) => ({
        label: f.label.trim(),
        value: f.value.trim(),
        sourceUrl: orNull(f.sourceUrl),
        asOf: f.asOf === '' ? null : f.asOf,
      })),
    reviewedAt: draft.reviewedAt === '' ? null : draft.reviewedAt,
    published: draft.published,
    referral:
      draft.referral.url.trim() === ''
        ? null
        : {
            url: draft.referral.url.trim(),
            code: orNull(draft.referral.code),
            benefit: orNull(draft.referral.benefit),
          },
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
    links: [...draft.links, ...newLinks.map((url) => ({ label: linkLabel(url), url, kind: 'other' as const }))],
    deadlines: [
      ...draft.deadlines,
      ...missing(draft.deadlines, project.deadlines, (d) => `${d.date} ${lower(d.what)}`),
    ],
    tasks: [...draft.tasks, ...newTasks.map((title) => ({ ...EMPTY_TASK, title }))],
  };
}
