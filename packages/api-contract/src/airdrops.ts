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
