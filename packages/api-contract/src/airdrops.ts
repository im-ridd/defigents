import { z } from 'zod';
import { isoDate, uuid } from './common.ts';
import { decimalString, tenantParams } from './portfolio.ts';

/**
 * Airdrops (Fase 2, ADR 0037): a catalog of cards shared by every workspace, curated by the
 * platform's own account, and what each workspace does about them.
 */

export const airdropCategory = z.enum([
  'perp_dex',
  'dex_or_defi',
  'testnet',
  'quests',
  'points_program',
  'node',
  'nft',
  'wallet_or_app',
  'other',
]);
export type AirdropCategory = z.infer<typeof airdropCategory>;

/** Where the airdrop is: still to farm, snapshot announced, claim open, over. */
export const airdropStatus = z.enum(['farming', 'snapshot', 'claim', 'ended']);
export type AirdropStatus = z.infer<typeof airdropStatus>;

/** What farming it costs, roughly. */
export const airdropCost = z.enum(['free', 'low', 'medium', 'high']);
export type AirdropCost = z.infer<typeof airdropCost>;

export const taskRepeat = z.enum(['once', 'daily', 'weekly']);
export type TaskRepeat = z.infer<typeof taskRepeat>;

/** What the workspace does about a card. */
export const trackingState = z.enum(['watching', 'farming', 'done', 'skipped']);
export type TrackingState = z.infer<typeof trackingState>;

/** A link the page can open: https only, never `javascript:` or plain http. */
const httpsUrl = z.url({ protocol: /^https$/ }).max(2048);
const shortText = (max: number) => z.string().trim().min(1).max(max);

export const airdropLink = z.object({ label: shortText(60), url: httpsUrl });
export type AirdropLink = z.infer<typeof airdropLink>;

export const airdropDeadline = z.object({ what: shortText(120), date: z.iso.date() });
export type AirdropDeadline = z.infer<typeof airdropDeadline>;

/** A DefiLlama or CoinGecko id: lowercase words joined by hyphens or dots (`stake.link`). */
export const providerId = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9][a-z0-9.-]{0,99}$/);

export const airdropRaiseView = z.object({
  date: isoDate,
  /** `Seed`, `Series A`… */
  round: z.string().nullable(),
  amountUsd: decimalString.nullable(),
  valuationUsd: decimalString.nullable(),
  leadInvestors: z.array(z.string()),
  otherInvestors: z.array(z.string()),
});
export type AirdropRaiseView = z.infer<typeof airdropRaiseView>;

export const airdropHackView = z.object({
  date: isoDate,
  lostUsd: decimalString.nullable(),
  returnedUsd: decimalString.nullable(),
  classification: z.string().nullable(),
});
export type AirdropHackView = z.infer<typeof airdropHackView>;

/** Public facts about a card's project (A3), read from DefiLlama every 6 hours. */
export const airdropFactsView = z.object({
  /** The DefiLlama project read, and whether the card names it or it was found by the card's name. */
  defillama: z
    .object({ slug: z.string(), name: z.string(), url: z.string(), matchedBy: z.enum(['card', 'name']) })
    .nullable(),
  tvlUsd: decimalString.nullable(),
  /** Percent over 30 days. */
  tvlChange30d: decimalString.nullable(),
  /** Since when the project is around: its first deposits or first funding round. */
  since: isoDate.nullable(),
  /** Oldest first. */
  raises: z.array(airdropRaiseView),
  /** Oldest first. */
  hacks: z.array(airdropHackView),
  /** Its token, listed on CoinGecko; null while it has none. */
  token: z
    .object({
      coingeckoId: z.string(),
      symbol: z.string().nullable(),
      priceUsd: decimalString.nullable(),
      marketCapUsd: decimalString.nullable(),
      url: z.string(),
    })
    .nullable(),
  checkedAt: isoDate,
});
export type AirdropFactsView = z.infer<typeof airdropFactsView>;

export const airdropSummary = z.object({
  id: uuid,
  name: z.string(),
  ticker: z.string().nullable(),
  category: airdropCategory,
  status: airdropStatus,
  chains: z.array(z.string()),
  /** Funds raised, exact decimal; null when unknown. */
  raisedUsd: decimalString.nullable(),
  cost: airdropCost.nullable(),
  /** The first deadline from today on. */
  nextDeadline: airdropDeadline.nullable(),
  tasks: z.number().int().nonnegative(),
  /** Tasks the workspace has done (a daily task counts only on the day it was done). */
  tasksDone: z.number().int().nonnegative(),
  /** What the workspace does about it; null when it does not track it. */
  tracking: trackingState.nullable(),
  updatedAt: isoDate,
});
export type AirdropSummary = z.infer<typeof airdropSummary>;

export const airdropsResponse = z.object({
  /** Upcoming deadlines first, then the newest. */
  projects: z.array(airdropSummary),
});
export type AirdropsResponse = z.infer<typeof airdropsResponse>;

export const airdropTaskView = z.object({
  id: uuid,
  title: z.string(),
  url: z.string().nullable(),
  repeat: taskRepeat,
  /** Done by the workspace: ever for a one-off task, today or this week for a repeating one. */
  done: z.boolean(),
});
export type AirdropTaskView = z.infer<typeof airdropTaskView>;

export const airdropUpdateView = z.object({
  id: uuid,
  postedAt: isoDate,
  text: z.string(),
  sourceUrl: z.string().nullable(),
});
export type AirdropUpdateView = z.infer<typeof airdropUpdateView>;

export const airdropTrackingView = z.object({
  state: trackingState,
  /** Wallets of the workspace used for it (those still in the workspace). */
  walletIds: z.array(uuid),
  spentUsd: decimalString.nullable(),
  notes: z.string().nullable(),
  updatedAt: isoDate,
});
export type AirdropTrackingView = z.infer<typeof airdropTrackingView>;

export const airdropCardResponse = airdropSummary.extend({
  backers: z.array(z.string()),
  why: z.string(),
  links: z.array(airdropLink),
  /** Every deadline, earliest first. */
  deadlines: z.array(airdropDeadline),
  sourceUrl: z.string().nullable(),
  /** The DefiLlama id the card names; null when it is looked up by name. */
  defillama: z.string().nullable(),
  /** The CoinGecko id of its token the card names, when DefiLlama does not know it. */
  coingecko: z.string().nullable(),
  /** Null until the facts are read, or when nothing is known about the project. */
  facts: airdropFactsView.nullable(),
  taskList: z.array(airdropTaskView),
  /** Newest first. */
  updates: z.array(airdropUpdateView),
  mine: airdropTrackingView.nullable(),
  createdAt: isoDate,
});
export type AirdropCardResponse = z.infer<typeof airdropCardResponse>;

export const airdropParams = tenantParams.extend({ projectId: uuid });

/** What the workspace saves about a card (owners and admins). */
export const airdropTrackingBody = z.object({
  state: trackingState,
  walletIds: z.array(uuid).max(50),
  /** The tasks checked now: those already done keep the day they were done. */
  tasksDone: z.array(uuid).max(100),
  /** A non-negative exact decimal; null when not counted. */
  spentUsd: z
    .string()
    .trim()
    .regex(/^\d+(?:\.\d+)?$/)
    .max(30)
    .nullable(),
  notes: z.string().trim().max(2000).nullable(),
});
export type AirdropTrackingBody = z.input<typeof airdropTrackingBody>;

// ---------------------------------------------------------------------------------------------
// Curation: the platform's own account only (ADR 0031); anyone else finds nothing.
// ---------------------------------------------------------------------------------------------

export const airdropTaskBody = z.object({
  /** The id of one of the card's tasks to keep it (and what workspaces checked); none for a new one. */
  id: uuid.optional(),
  title: shortText(200),
  url: httpsUrl.nullable(),
  repeat: taskRepeat,
});
export type AirdropTaskBody = z.input<typeof airdropTaskBody>;

export const airdropCardBody = z.object({
  name: shortText(80),
  ticker: z.string().trim().min(1).max(20).nullable(),
  category: airdropCategory,
  status: airdropStatus,
  chains: z.array(shortText(40)).max(12),
  raisedUsd: z
    .string()
    .trim()
    .regex(/^\d+(?:\.\d+)?$/)
    .max(30)
    .nullable(),
  backers: z.array(shortText(80)).max(30),
  cost: airdropCost.nullable(),
  why: z.string().trim().max(4000),
  links: z.array(airdropLink).max(10),
  deadlines: z.array(airdropDeadline).max(10),
  sourceUrl: httpsUrl.nullable(),
  /** The project's DefiLlama id for its facts; null to look it up by the card's name. */
  defillama: providerId.nullable(),
  /** Its token's CoinGecko id, when DefiLlama does not know it. */
  coingecko: providerId.nullable(),
  tasks: z.array(airdropTaskBody).max(30),
});
export type AirdropCardBody = z.input<typeof airdropCardBody>;

export const airdropSavedResponse = z.object({ id: uuid });
export type AirdropSavedResponse = z.infer<typeof airdropSavedResponse>;

export const airdropProjectParams = z.object({ projectId: uuid });
export const airdropUpdateParams = airdropProjectParams.extend({ updateId: uuid });

export const airdropUpdateBody = z.object({
  /** When it happened; now when not given. */
  postedAt: isoDate.optional(),
  text: shortText(4000),
  sourceUrl: httpsUrl.nullable(),
});
export type AirdropUpdateBody = z.input<typeof airdropUpdateBody>;

// ---------------------------------------------------------------------------------------------
// The inbox (Fase 2 A2): what the language model read in the channel's posts, for the operator to
// approve, correct or dismiss. The platform's own account only.
// ---------------------------------------------------------------------------------------------

/** A project as a post describes it: only what the post says, read by the model. */
export const proposedProject = z.object({
  name: z.string(),
  ticker: z.string().nullable(),
  category: airdropCategory,
  chains: z.array(z.string()),
  status: airdropStatus.nullable(),
  raisedUsd: z.string().nullable(),
  backers: z.array(z.string()),
  cost: airdropCost.nullable(),
  tasks: z.array(z.string()),
  deadlines: z.array(z.object({ what: z.string(), date: z.string() })),
  /** Only links the post really has. */
  links: z.array(z.string()),
  why: z.string(),
});
export type ProposedProject = z.infer<typeof proposedProject>;

export const postKind = z.enum(['new_airdrop', 'airdrop_update', 'claim_or_tge', 'market_or_trading', 'other']);
export type PostKind = z.infer<typeof postKind>;

export const airdropProposalSummary = z.object({
  id: uuid,
  name: z.string(),
  /** The card it updates (matched by name or by the post it answers); null for a new card. */
  projectId: uuid.nullable(),
  projectName: z.string().nullable(),
  kind: postKind.nullable(),
  /** What the post says, in one sentence. */
  summary: z.string().nullable(),
  postedAt: isoDate,
  /** `telegram:<channel>`, or `manual` for a post the operator pasted. */
  source: z.string(),
});
export type AirdropProposalSummary = z.infer<typeof airdropProposalSummary>;

export const airdropProposalsResponse = z.object({
  /** Oldest first: a reply comes after the post it answers. */
  proposals: z.array(airdropProposalSummary),
  /** Posts waiting for the model, and those it could not read. */
  pendingPosts: z.number().int().nonnegative(),
  failedPosts: z.number().int().nonnegative(),
});
export type AirdropProposalsResponse = z.infer<typeof airdropProposalsResponse>;

export const airdropProposalResponse = airdropProposalSummary.extend({
  project: proposedProject,
  postText: z.string(),
  postUrl: z.string().nullable(),
});
export type AirdropProposalResponse = z.infer<typeof airdropProposalResponse>;

export const airdropProposalParams = z.object({ proposalId: uuid });

export const airdropApproveBody = z.object({
  /** The card to replace; null to create a new one. */
  projectId: uuid.nullable(),
  card: airdropCardBody,
  /** A line for the card's timeline, dated and linked to the post; null for none. */
  update: shortText(4000).nullable(),
});
export type AirdropApproveBody = z.input<typeof airdropApproveBody>;

/** A post the operator pastes: an airdrop found elsewhere, read by the same model. */
export const airdropPostBody = z.object({
  text: shortText(8000),
  url: httpsUrl.nullable(),
});
export type AirdropPostBody = z.input<typeof airdropPostBody>;
