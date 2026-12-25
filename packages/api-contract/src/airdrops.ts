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

/**
 * How a task is done (A8): many airdrops are not farmed on chain, so a card says it for each task.
 */
export const taskKind = z.enum([
  'onchain',
  'account',
  'social',
  'quest',
  'testnet',
  'node',
  'deposit',
  'trading',
  'referral',
  'other',
]);
export type TaskKind = z.infer<typeof taskKind>;

/** How much we think a card is worth it (A8): an editorial judgement, with the facts beside it. */
export const airdropPriority = z.enum(['high', 'medium', 'watch']);
export type AirdropPriority = z.infer<typeof airdropPriority>;

/** What farming it asks of the user besides time and money (A8). */
export const airdropRequirement = z.enum([
  'wallet',
  'email',
  'x',
  'discord',
  'telegram',
  'kyc',
  'phone',
  'invite_code',
]);
export type AirdropRequirement = z.infer<typeof airdropRequirement>;

/** What a link is (A8); `source` is material the card was written from. */
export const linkKind = z.enum(['website', 'app', 'docs', 'x', 'discord', 'telegram', 'source', 'other']);
export type LinkKind = z.infer<typeof linkKind>;

/** What the workspace does about a card. */
export const trackingState = z.enum(['watching', 'farming', 'done', 'skipped']);
export type TrackingState = z.infer<typeof trackingState>;

/** A link the page can open: https only, never `javascript:` or plain http. */
const httpsUrl = z.url({ protocol: /^https$/ }).max(2048);
const shortText = (max: number) => z.string().trim().min(1).max(max);

export const airdropLink = z.object({ label: shortText(60), url: httpsUrl, kind: linkKind.default('other') });
export type AirdropLink = z.infer<typeof airdropLink>;

/** A fact about the project worth knowing (A8): tokenomics, a points conversion, a season, with its source. */
export const airdropKeyFact = z.object({
  label: shortText(60),
  value: shortText(200),
  sourceUrl: httpsUrl.nullable(),
  /** The day the fact was true or published. */
  asOf: z.iso.date().nullable(),
});
export type AirdropKeyFact = z.infer<typeof airdropKeyFact>;

/** Our referral for a card (A9): the page offers it as the way to join, marked as ours. */
export const airdropReferral = z.object({
  url: httpsUrl,
  code: shortText(60).nullable().default(null),
  /** What joining with it gives the user ("+5% points"); null when nothing. */
  benefit: shortText(120).nullable().default(null),
});
export type AirdropReferral = z.infer<typeof airdropReferral>;

/** A private key or seed is never stored: 64 hex digits, or several words. */
const SECRET_LIKE = /^(?:0x)?[0-9a-fA-F]{64}$/;

/**
 * An account the workspace has on a project that is not one of its wallets (A9): a wallet the
 * protocol made for it, a deposit address, a user id. Public identifiers only.
 */
export const airdropAccount = z.object({
  label: shortText(40),
  address: shortText(100)
    .regex(/^\S+$/, 'One word: an address or an id')
    .refine((value) => !SECRET_LIKE.test(value), { message: 'Looks like a private key: only public addresses' }),
});
export type AirdropAccount = z.infer<typeof airdropAccount>;

export const airdropDeadline = z.object({ what: shortText(120), date: z.iso.date() });
export type AirdropDeadline = z.infer<typeof airdropDeadline>;

/** A DefiLlama or CoinGecko id: lowercase words joined by hyphens or dots (`stake.link`). */
export const providerId = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9][a-z0-9.-]{0,99}$/);

const EVM_ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const SOLANA_ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

/** A project's contract (EVM, kept in lower case) or Solana program (A4). */
export const contractAddress = z
  .string()
  .trim()
  .refine((value) => EVM_ADDRESS.test(value) || SOLANA_ADDRESS.test(value), {
    message: 'Not an EVM contract or a Solana program address',
  })
  .transform((value) => (EVM_ADDRESS.test(value) ? value.toLowerCase() : value));

/**
 * What the workspace's wallets did with a project (A4): the transactions they sent to its
 * contracts and programs, read from the history already stored.
 */
export const airdropActivityView = z.object({
  transactions: z.number().int().nonnegative(),
  /** Wallets that sent at least one. */
  wallets: z.number().int().nonnegative(),
  firstAt: isoDate.nullable(),
  lastAt: isoDate.nullable(),
  /** Network fees paid, each at the dollar price of its day. */
  feesUsd: decimalString,
  /** Fees without a price for their day, left out of `feesUsd`. */
  unpricedFees: z.number().int().nonnegative(),
  /** The fees plus what the workspace wrote it spent. */
  costUsd: decimalString,
});
export type AirdropActivityView = z.infer<typeof airdropActivityView>;

/** Trading venues read by address (A5): the card's trading counts there. */
export const airdropVenue = z.enum(['pacifica']);
export type AirdropVenue = z.infer<typeof airdropVenue>;

/** Points programs read by address (A10): the workspace's points on the card are read, not typed. */
export const airdropPointSource = z.enum(['imperial']);
export type AirdropPointSource = z.infer<typeof airdropPointSource>;

/**
 * What the workspace's wallets did on the card's venue (A5): fills, volume, fees and PnL read from
 * the venue's public API by the wallets' addresses.
 */
export const airdropTradingView = z.object({
  venue: airdropVenue,
  /** Wallets the venue has an account for. */
  accounts: z.number().int().nonnegative(),
  fills: z.number().int().nonnegative(),
  volumeUsd: decimalString,
  /** Volume of the last seven days. */
  volume7dUsd: decimalString,
  feesUsd: decimalString,
  /** PnL of the closed trades, fees taken out. */
  realizedPnlUsd: decimalString,
  /** Of the accounts now; null without accounts. */
  equityUsd: decimalString.nullable(),
  /** Since the accounts were opened, open positions included; null without accounts. */
  pnlUsd: decimalString.nullable(),
  firstAt: isoDate.nullable(),
  lastAt: isoDate.nullable(),
  /** False while older fills are still being read. */
  complete: z.boolean(),
  /** The oldest reading of the wallets; null before the first. */
  checkedAt: isoDate.nullable(),
});
export type AirdropTradingView = z.infer<typeof airdropTradingView>;

/** What the airdrop cost the workspace so far, and per point (A5). */
export const airdropCostView = z.object({
  /** Network fees (A4), venue fees (A5) and what the workspace wrote it spent. */
  totalUsd: decimalString,
  points: decimalString.nullable(),
  /** Null without points. */
  perPointUsd: decimalString.nullable(),
});
export type AirdropCostView = z.infer<typeof airdropCostView>;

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
  /** What the project is, in one line (A8). */
  tagline: z.string().nullable(),
  priority: airdropPriority.nullable(),
  /** False for a draft: only the curator sees it. */
  published: z.boolean(),
  /** Changes when the logo does; null without one. The logo is at `/airdrops/:id/logo?v=…`. */
  logoVersion: z.string().nullable(),
  /** The first deadline from today on. */
  nextDeadline: airdropDeadline.nullable(),
  tasks: z.number().int().nonnegative(),
  /** Tasks the workspace has done (a daily task counts only on the day it was done). */
  tasksDone: z.number().int().nonnegative(),
  /** What the workspace does about it; null when it does not track it. */
  tracking: trackingState.nullable(),
  /**
   * The last transaction a wallet of the workspace sent to the project's contracts (A4), or its
   * last fill on the project's venue (A5).
   */
  lastActivityAt: isoDate.nullable(),
  /** The points the workspace noted last (A9), and the day it did. */
  points: decimalString.nullable(),
  pointsDay: z.iso.date().nullable(),
  /** The points it had seven days ago (its last note until then), for the week's progress. */
  pointsWeekAgo: decimalString.nullable(),
  /** The program whose points are read by the wallets' addresses (A10); null when they are typed. */
  pointsSource: airdropPointSource.nullable(),
  /** The last points were read from the program, not typed (A10). */
  pointsRead: z.boolean(),
  /** The last day the workspace checked a task or noted its points (A9); a reading (A10) is not farming. */
  lastFarmedDay: z.iso.date().nullable(),
  updatedAt: isoDate,
});
export type AirdropSummary = z.infer<typeof airdropSummary>;

export const airdropsResponse = z.object({
  /** Upcoming deadlines first, then the newest. */
  projects: z.array(airdropSummary),
});
export type AirdropsResponse = z.infer<typeof airdropsResponse>;

/** The campaigns a points plan can make the volume of (ADR 0047), as in `CAMPAIGN_VENUES` of the strategies. */
export const planCampaign = z.enum(['pacifica', 'arch', 'imperial']);
export type PlanCampaign = z.infer<typeof planCampaign>;

/**
 * The volume a trading task takes (Agents 6-2): how much, how often and until when, and either the campaign
 * a points plan can make it for or why there is no plan.
 */
export const tradingGoal = z
  .object({
    /** USD at every round, a positive exact decimal. */
    volumeUsd: z
      .string()
      .trim()
      .regex(/^\d{1,12}(?:\.\d{1,2})?$/)
      .refine((value) => Number(value) > 0, { message: 'More than zero' }),
    /** Days between two rounds. */
    everyDays: z.number().int().min(1).max(30),
    /** The last day; null while the campaign has no announced end. */
    until: z.iso.date().nullable(),
    /** Whether the campaign asks for this volume, or it is a target of ours. */
    askedBy: z.enum(['campaign', 'us']),
    campaign: planCampaign.nullable(),
    noPlan: shortText(200).nullable(),
  })
  .refine((goal) => (goal.campaign === null) !== (goal.noPlan === null), {
    message: 'Either the campaign of a plan or why there is none',
  });
export type TradingGoal = z.infer<typeof tradingGoal>;

export const airdropTaskView = z.object({
  id: uuid,
  title: z.string(),
  url: z.string().nullable(),
  repeat: taskRepeat,
  kind: taskKind,
  /** The volume it takes; null when it is not about volume, or nobody wrote it. */
  trading: tradingGoal.nullable(),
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
  /** Points earned, typed by hand. */
  points: decimalString.nullable(),
  notes: z.string().nullable(),
  /** Its accounts on the project that are not wallets of the workspace (A9). */
  accounts: z.array(airdropAccount),
  updatedAt: isoDate,
});
export type AirdropTrackingView = z.infer<typeof airdropTrackingView>;

/** Points the workspace had on a day, as typed (A8). */
export const airdropPointsView = z.object({ day: z.iso.date(), points: decimalString });
export type AirdropPointsView = z.infer<typeof airdropPointsView>;

/** A day the workspace farmed (A9): the tasks it checked and the points it noted. */
export const airdropFarmDayView = z.object({
  day: z.iso.date(),
  tasks: z.array(z.string()),
  points: decimalString.nullable(),
});
export type AirdropFarmDayView = z.infer<typeof airdropFarmDayView>;

/** How long the workspace has been farming a card (A9), from the days it checked tasks or noted points. */
export const airdropFarmingView = z.object({
  days: z.number().int().nonnegative(),
  /** Distinct ISO weeks (Monday to Sunday, UTC). */
  weeks: z.number().int().nonnegative(),
  firstDay: z.iso.date().nullable(),
});
export type AirdropFarmingView = z.infer<typeof airdropFarmingView>;

export const airdropCardResponse = airdropSummary.extend({
  backers: z.array(z.string()),
  why: z.string(),
  risks: z.array(z.string()),
  requirements: z.array(airdropRequirement),
  /** Money it takes, roughly ("$100-500 deposit"). */
  capital: z.string().nullable(),
  /** Time it takes, roughly ("10 minutes a day"). */
  timeNeeded: z.string().nullable(),
  keyFacts: z.array(airdropKeyFact),
  /** The day the card was last checked against its sources. */
  reviewedAt: z.iso.date().nullable(),
  referral: airdropReferral.nullable(),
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
  /** The project's contracts and programs. */
  contracts: z.array(z.string()),
  /** Null when the card names no contracts. */
  activity: airdropActivityView.nullable(),
  /** The venue whose trading counts for it. */
  venue: airdropVenue.nullable(),
  /** Null when the card names no venue. */
  trading: airdropTradingView.nullable(),
  /** Null when the workspace does not track it. */
  costs: airdropCostView.nullable(),
  taskList: z.array(airdropTaskView),
  /** Newest first. */
  updates: z.array(airdropUpdateView),
  mine: airdropTrackingView.nullable(),
  /** The workspace's points over time, oldest first; empty when it never typed any. */
  pointsHistory: z.array(airdropPointsView),
  farming: airdropFarmingView,
  /** The days farmed, newest first (the last 60). */
  farmLog: z.array(airdropFarmDayView),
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
  /** Points earned so far, a non-negative exact decimal; null when unknown. */
  points: z
    .string()
    .trim()
    .regex(/^\d+(?:\.\d+)?$/)
    .max(30)
    .nullable()
    .default(null),
  notes: z.string().trim().max(2000).nullable(),
  /** The accounts on the project (A9); absent keeps those saved. */
  accounts: z.array(airdropAccount).max(10).optional(),
});
export type AirdropTrackingBody = z.input<typeof airdropTrackingBody>;

/** Points noted from the list or the card (A9): saved as today's, the card tracked as farmed. */
export const airdropPointsBody = z.object({
  points: z
    .string()
    .trim()
    .regex(/^\d+(?:\.\d+)?$/)
    .max(30),
});
export type AirdropPointsBody = z.input<typeof airdropPointsBody>;

// ---------------------------------------------------------------------------------------------
// Curation: the platform's own account only (ADR 0031); anyone else finds nothing.
// ---------------------------------------------------------------------------------------------

export const airdropTaskBody = z
  .object({
    /** The id of one of the card's tasks to keep it (and what workspaces checked); none for a new one. */
    id: uuid.optional(),
    title: shortText(200),
    url: httpsUrl.nullable(),
    repeat: taskRepeat,
    kind: taskKind.default('other'),
    trading: tradingGoal.nullable().default(null),
  })
  .refine((task) => task.trading === null || task.kind === 'trading', {
    message: 'Only a trading task has a volume',
    path: ['trading'],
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
  tagline: z.string().trim().min(1).max(140).nullable().default(null),
  priority: airdropPriority.nullable().default(null),
  risks: z.array(shortText(300)).max(10).default([]),
  requirements: z.array(airdropRequirement).max(8).default([]),
  capital: shortText(80).nullable().default(null),
  timeNeeded: shortText(80).nullable().default(null),
  keyFacts: z.array(airdropKeyFact).max(20).default([]),
  reviewedAt: z.iso.date().nullable().default(null),
  /** Drafts are seen only by the curator. Absent: a new card is a draft, a card replaced keeps its state. */
  published: z.boolean().optional(),
  /** Our referral (A9); null when we have none. */
  referral: airdropReferral.nullable().default(null),
  links: z.array(airdropLink).max(20),
  deadlines: z.array(airdropDeadline).max(10),
  sourceUrl: httpsUrl.nullable(),
  /** The project's DefiLlama id for its facts; null to look it up by the card's name. */
  defillama: providerId.nullable(),
  /** Its token's CoinGecko id, when DefiLlama does not know it. */
  coingecko: providerId.nullable(),
  /** Its contracts and programs, so the wallets' transactions with it are found. */
  contracts: z.array(contractAddress).max(20),
  /** The venue whose trading counts for it, read by the wallets' addresses. */
  venue: airdropVenue.nullable().default(null),
  /** The points program read by the wallets' addresses (A10); null when the points are typed. */
  pointsSource: airdropPointSource.nullable().default(null),
  tasks: z.array(airdropTaskBody).max(30),
});
export type AirdropCardBody = z.input<typeof airdropCardBody>;

export const airdropSavedResponse = z.object({ id: uuid });

/** Publishes a draft, or takes a card back to draft. */
export const airdropPublishBody = z.object({ published: z.boolean() });
export type AirdropPublishBody = z.input<typeof airdropPublishBody>;

/** The logo images a card accepts: never SVG, which can carry scripts. */
export const logoMime = z.enum(['image/png', 'image/jpeg', 'image/webp']);
export type LogoMime = z.infer<typeof logoMime>;
/** The largest logo, in bytes. */
export const LOGO_MAX_BYTES = 262_144;

/** A logo uploaded by the curator, base64 encoded. */
export const airdropLogoBody = z.object({
  mime: logoMime,
  data: z
    .string()
    .max(Math.ceil(LOGO_MAX_BYTES / 3) * 4)
    .regex(/^[A-Za-z0-9+/]+={0,2}$/),
});
export type AirdropLogoBody = z.input<typeof airdropLogoBody>;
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

/**
 * The open proposals about one project (grouped by card, name, the project's own site and the
 * replies between posts), reviewed and merged together.
 */
export const airdropProposalGroupSummary = z.object({
  /** Its first proposal, which opens the group. */
  id: uuid,
  name: z.string(),
  /** The card it updates; null for a new card. */
  projectId: uuid.nullable(),
  projectName: z.string().nullable(),
  /** How many posts it gathers. */
  posts: z.number().int().positive(),
  /** Of the newest post. */
  kind: postKind.nullable(),
  summary: z.string().nullable(),
  /** The newest status the posts give; null when none does. */
  status: airdropStatus.nullable(),
  firstPostedAt: isoDate,
  lastPostedAt: isoDate,
  /** Whether a post of it was pasted by the operator. */
  pasted: z.boolean(),
  /** A card or another group whose name looks like the same project (A7): a hint, not a match. */
  similarTo: z.string().nullable(),
});
export type AirdropProposalGroupSummary = z.infer<typeof airdropProposalGroupSummary>;

export const airdropProposalsResponse = z.object({
  /** Newest activity first. */
  groups: z.array(airdropProposalGroupSummary),
  /** Posts waiting for the model, and those it could not read. */
  pendingPosts: z.number().int().nonnegative(),
  failedPosts: z.number().int().nonnegative(),
});
export type AirdropProposalsResponse = z.infer<typeof airdropProposalsResponse>;

/** One post of a group, with what the model read in it. */
export const airdropProposalView = z.object({
  id: uuid,
  kind: postKind.nullable(),
  /** What the post says, in one sentence. */
  summary: z.string().nullable(),
  postedAt: isoDate,
  /** `telegram:<channel>`, or `manual` for a post the operator pasted. */
  source: z.string(),
  project: proposedProject,
  postText: z.string(),
  postUrl: z.string().nullable(),
});
export type AirdropProposalView = z.infer<typeof airdropProposalView>;

/** The group a proposal belongs to, opened for review. */
export const airdropProposalGroupResponse = z.object({
  id: uuid,
  name: z.string(),
  projectId: uuid.nullable(),
  projectName: z.string().nullable(),
  /** Oldest first: merged in this order, the newest news wins. */
  proposals: z.array(airdropProposalView).min(1),
  /** Cards whose name looks like the same project (A7): the group may be news about one of them. */
  similarCards: z.array(z.object({ id: uuid, name: z.string() })),
});
export type AirdropProposalGroupResponse = z.infer<typeof airdropProposalGroupResponse>;

export const airdropProposalParams = z.object({ proposalId: uuid });

/** At most this many proposals are decided together. */
const GROUP_LIMIT = 100;

export const airdropApproveBody = z.object({
  /** The card to replace; null to create a new one. */
  projectId: uuid.nullable(),
  card: airdropCardBody,
  /** The proposals approved with it (those reviewed), each with its timeline line (null for none). */
  proposals: z
    .array(z.object({ id: uuid, update: shortText(4000).nullable() }))
    .min(1)
    .max(GROUP_LIMIT),
});
export type AirdropApproveBody = z.input<typeof airdropApproveBody>;

export const airdropDismissBody = z.object({
  /** The proposals dismissed together (those reviewed). */
  ids: z.array(uuid).min(1).max(GROUP_LIMIT),
});
export type AirdropDismissBody = z.input<typeof airdropDismissBody>;

// ---------------------------------------------------------------------------------------------
// The radar (A8c, ADR 0038): the projects the channel names as opportunities, without a card, with
// the posts about them. The operator decides which to analyze; the cards are written after it.
// ---------------------------------------------------------------------------------------------

/** New, to analyze, to keep an eye on, ignored, or a card was written from it. */
export const candidateState = z.enum(['new', 'analyze', 'watch', 'ignored', 'card']);
export type CandidateState = z.infer<typeof candidateState>;

export const airdropCandidateSummary = z.object({
  id: uuid,
  name: z.string(),
  state: candidateState,
  /** When the state last changed. */
  stateAt: isoDate,
  note: z.string(),
  /** The card written from it. */
  projectId: uuid.nullable(),
  /** How many posts are about it, and how many came after its state last changed. */
  posts: z.number().int().nonnegative(),
  newPosts: z.number().int().nonnegative(),
  /** Its first and newest post (when it was made, if it has none). */
  firstPostedAt: isoDate,
  lastPostedAt: isoDate,
  /** Of the newest post. */
  kind: postKind.nullable(),
  summary: z.string().nullable(),
  /** The newest status and category the posts give; null when none does. */
  status: airdropStatus.nullable(),
  category: airdropCategory.nullable(),
  /** Why the channel finds it interesting, from the newest post that says. */
  why: z.string().nullable(),
  /** Whether a post of it was pasted by the operator. */
  pasted: z.boolean(),
  /** A card or another candidate whose name looks like the same project: a hint, not a match. */
  similarTo: z.string().nullable(),
});
export type AirdropCandidateSummary = z.infer<typeof airdropCandidateSummary>;

export const airdropCandidatesResponse = z.object({
  /** Newest post first. */
  candidates: z.array(airdropCandidateSummary),
});
export type AirdropCandidatesResponse = z.infer<typeof airdropCandidatesResponse>;

/** Where a candidate can be merged: another candidate, or a card it is news about. */
export const mergeTargetKind = z.enum(['candidate', 'card']);
export type MergeTargetKind = z.infer<typeof mergeTargetKind>;

export const airdropMergeTarget = z.object({
  kind: mergeTargetKind,
  id: uuid,
  name: z.string(),
  /** Its name looks like the candidate's. */
  similar: z.boolean(),
});
export type AirdropMergeTarget = z.infer<typeof airdropMergeTarget>;

/** A candidate opened: its posts, newest first, and where it can be merged (similar ones first). */
export const airdropCandidateResponse = airdropCandidateSummary.extend({
  signals: z.array(airdropProposalView),
  targets: z.array(airdropMergeTarget),
});
export type AirdropCandidateResponse = z.infer<typeof airdropCandidateResponse>;

export const airdropCandidateParams = z.object({ candidateId: uuid });

/** The operator's decision and note; what is not given stays. A card's candidate keeps its state. */
export const airdropCandidateBody = z
  .object({
    state: candidateState.exclude(['card']).optional(),
    note: z.string().trim().max(2000).optional(),
  })
  .refine((body) => body.state !== undefined || body.note !== undefined, { message: 'Nothing to change' });
export type AirdropCandidateBody = z.input<typeof airdropCandidateBody>;

/** The candidate is the same project as the target: its posts move there and it goes away. */
export const airdropMergeBody = z.object({ into: mergeTargetKind, id: uuid });
export type AirdropMergeBody = z.input<typeof airdropMergeBody>;

/** A post the operator pastes: an airdrop found elsewhere, read by the same model. */
export const airdropPostBody = z.object({
  text: shortText(8000),
  url: httpsUrl.nullable(),
});
export type AirdropPostBody = z.input<typeof airdropPostBody>;

/** What an alert is about (A6): a claim or a snapshot of a tracked card, a deadline coming up. */
export const airdropAlertKind = z.enum(['claim', 'snapshot', 'deadline']);
export type AirdropAlertKind = z.infer<typeof airdropAlertKind>;

export const airdropAlertView = z.object({
  /** Stable while the alert is about the same thing; dismissed by it. */
  key: z.string(),
  kind: airdropAlertKind,
  projectId: uuid,
  name: z.string(),
  /** The deadline's day and what it is about; null for the other kinds. */
  deadline: airdropDeadline.nullable(),
});
export type AirdropAlertView = z.infer<typeof airdropAlertView>;

/** A reward a workspace wallet can claim, or will after the next distribution (A6, Merkl). */
export const claimableRewardView = z.object({
  walletId: uuid,
  walletLabel: z.string(),
  /** The wallet's address, for the distributor's claim page. */
  address: z.string(),
  chainId: z.string(),
  chainName: z.string(),
  assetId: z.string(),
  symbol: z.string(),
  /** Exact decimals in the token's units. */
  claimable: decimalString,
  pending: decimalString,
  /** What is claimable now is worth; null without a price. */
  valueUsd: decimalString.nullable(),
  checkedAt: isoDate,
});
export type ClaimableRewardView = z.infer<typeof claimableRewardView>;

export const airdropAlertsResponse = z.object({
  /** Most urgent first: claims, snapshots, then deadlines by day. Dismissed ones left out. */
  alerts: z.array(airdropAlertView),
  /** The biggest value first; the unpriced last. */
  rewards: z.array(claimableRewardView),
  /** What the rewards claimable now are worth, the priced ones. */
  rewardsValueUsd: decimalString,
});
export type AirdropAlertsResponse = z.infer<typeof airdropAlertsResponse>;

export const airdropAlertDismissBody = z.object({ key: shortText(300) });
export type AirdropAlertDismissBody = z.input<typeof airdropAlertDismissBody>;
