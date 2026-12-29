import {
  AIRDROP_CATEGORIES,
  POST_KINDS,
  PROJECT_ROLES,
  type AirdropDeadline,
  type AirdropExtractor,
  type AirdropStatus,
  type DecimalString,
  type ExtractionRequest,
  type PostExtraction,
  type ReadProject,
} from '@defigents/core';
import { z } from 'zod';
import { GeminiJson, type GeminiOptions } from './gemini-json.ts';

const STATUS_WORDS = ['farming', 'snapshot_announced', 'claim_open', 'tge_done', 'ended', 'unknown'] as const;
const COST_WORDS = ['free', 'low', 'medium', 'high', 'unknown'] as const;

/** The card status a status word means; null when the post does not say. */
const STATUS: Readonly<Record<(typeof STATUS_WORDS)[number], AirdropStatus | null>> = {
  farming: 'farming',
  snapshot_announced: 'snapshot',
  claim_open: 'claim',
  // After the token generation event the claim is what is left to do.
  tge_done: 'claim',
  ended: 'ended',
  unknown: null,
};

/** The answer's shape, given to the model (JSON Schema) and checked on the way back (Zod). */
const RESPONSE_JSON_SCHEMA = {
  type: 'object',
  properties: {
    kind: { type: 'string', enum: POST_KINDS, description: 'What the post is mainly about.' },
    projects: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          name: {
            type: 'string',
            description:
              'Project name as the post writes it. Only if the post names a project of the known list, use the spelling of the list.',
          },
          role: {
            type: 'string',
            enum: PROJECT_ROLES,
            description:
              'opportunity: something the reader can do now to earn an airdrop (farm points, use a testnet, deposit in a points campaign, register, claim). news: facts about it with nothing new to do (TGE date, tokenomics, points given out, a season ending). not_an_airdrop: promotions, cashback, referral or trading contests with fixed prizes, giveaways, refunds after a hack, a project shutting down, tools or strategies of the channel author.',
          },
          ticker: { type: ['string', 'null'] },
          category: { type: 'string', enum: AIRDROP_CATEGORIES },
          chains: { type: 'array', items: { type: 'string' } },
          status: { type: 'string', enum: STATUS_WORDS },
          raised_usd: {
            type: ['string', 'null'],
            description: 'Funds raised in USD as plain digits (e.g. "12500000"), only if the post says it.',
          },
          backers: { type: 'array', items: { type: 'string' } },
          cost: { type: 'string', enum: COST_WORDS },
          tasks: {
            type: 'array',
            items: { type: 'string' },
            description: 'Concrete actions to do, short, in English.',
          },
          deadlines: {
            type: 'array',
            items: {
              type: 'object',
              properties: { what: { type: 'string' }, date: { type: 'string', description: 'YYYY-MM-DD' } },
              required: ['what', 'date'],
            },
            description: 'Only dates the post gives as a day.',
          },
          links: {
            type: 'array',
            items: { type: 'string' },
            description: 'Project links in the post, never invented.',
          },
          why: { type: 'string', description: 'Why the author finds it interesting, one sentence in English.' },
        },
        required: [
          'name',
          'role',
          'category',
          'chains',
          'status',
          'backers',
          'cost',
          'tasks',
          'deadlines',
          'links',
          'why',
        ],
      },
    },
    summary: { type: 'string', description: 'What the post says, one sentence in English.' },
  },
  required: ['kind', 'projects', 'summary'],
} as const;

const INSTRUCTIONS = `You read posts of a Telegram channel that curates crypto airdrops (often in Italian).
For each post: say what it is about and, for every airdrop project it names, extract the facts and
say what it is to the reader (role). Only list projects the post names; the known list is only for
spelling, never a guess for a post that does not name a project. Only use what the post says; never
invent numbers, dates or links. Market opinions, token buys and trading calls are
"market_or_trading" with no projects unless they also give airdrop news.
Write tasks, why and summary in English. Today's date is the post date given.`;

const ProjectSchema = z.object({
  name: z.string(),
  // Unsure means news: it can update a card, never make one.
  role: z.enum(PROJECT_ROLES).catch('news'),
  ticker: z.string().nullish(),
  category: z.enum(AIRDROP_CATEGORIES).catch('other'),
  chains: z.array(z.string()).catch([]),
  status: z.enum(STATUS_WORDS).catch('unknown'),
  raised_usd: z.string().nullish(),
  backers: z.array(z.string()).catch([]),
  cost: z.enum(COST_WORDS).catch('unknown'),
  tasks: z.array(z.string()).catch([]),
  deadlines: z.array(z.object({ what: z.string(), date: z.string() })).catch([]),
  links: z.array(z.string()).catch([]),
  why: z.string().catch(''),
});

const ExtractionSchema = z.object({
  kind: z.enum(POST_KINDS),
  projects: z.array(ProjectSchema),
  summary: z.string(),
});

/** Limits on what a model may put in a field. */
const MAX_TEXT = 500;
const MAX_ITEMS = 12;
const DIGITS = /^\d{1,15}(?:\.\d{1,6})?$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

const short = (items: readonly string[]): string[] =>
  items
    .map((item) => item.trim().slice(0, MAX_TEXT))
    .filter((item) => item !== '')
    .slice(0, MAX_ITEMS);

const validDay = (date: string): boolean => DAY.test(date) && !Number.isNaN(Date.parse(`${date}T00:00:00Z`));

function httpsLink(link: string): boolean {
  if (!URL.canParse(link)) return false;
  const url = new URL(link);
  return url.protocol === 'https:' && link.length <= 2048;
}

function project(raw: z.infer<typeof ProjectSchema>): ReadProject {
  const ticker = raw.ticker?.replace(/^\$/, '').trim() ?? '';
  const raised = raw.raised_usd?.trim() ?? '';
  return {
    name: raw.name.trim().slice(0, 80),
    role: raw.role,
    ticker: ticker === '' ? null : ticker.slice(0, 20),
    category: raw.category,
    chains: short(raw.chains),
    status: STATUS[raw.status],
    raisedUsd: DIGITS.test(raised) ? (raised as DecimalString) : null,
    backers: short(raw.backers),
    cost: raw.cost === 'unknown' ? null : raw.cost,
    tasks: short(raw.tasks),
    deadlines: raw.deadlines
      .filter((d) => validDay(d.date) && d.what.trim() !== '')
      .map((d): AirdropDeadline => ({ what: d.what.trim().slice(0, 120), date: d.date }))
      .slice(0, MAX_ITEMS),
    links: raw.links
      .map((l) => l.trim())
      .filter(httpsLink)
      .slice(0, MAX_ITEMS),
    why: raw.why.trim().slice(0, MAX_TEXT),
  };
}

/**
 * Reads a post with a Gemini model (ADR 0037), the answer bound to a JSON schema and checked again
 * here. Only the post's public text and the names of the catalog's cards are sent.
 */
export class GeminiAirdropExtractor implements AirdropExtractor {
  readonly id: string;
  readonly #model: GeminiJson;

  constructor(options: GeminiOptions) {
    this.#model = new GeminiJson(options);
    this.id = this.#model.id;
  }

  async extract(request: ExtractionRequest): Promise<PostExtraction> {
    const known = request.knownProjects.length > 0 ? request.knownProjects.join(', ') : 'none';
    const prompt = `${INSTRUCTIONS}\n\nKnown projects: ${known}\n\nPost date: ${request.postedAt.toISOString().slice(0, 10)}\nPost:\n${request.text}`;
    const { kind, summary, projects } = await this.#model.ask(prompt, RESPONSE_JSON_SCHEMA, ExtractionSchema);
    return {
      kind,
      summary: summary.trim().slice(0, MAX_TEXT),
      projects: projects
        .map(project)
        .filter((p) => p.name !== '')
        .slice(0, MAX_ITEMS),
    };
  }
}
