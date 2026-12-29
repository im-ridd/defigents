import type { DecimalString } from '../decimal.ts';
import type { Provider } from '../portfolio/ports.ts';

/**
 * Airdrops (Fase 2, ADR 0037): posts of a curated channel, what a language model reads in them, and
 * the proposals the curator approves.
 */

export const AIRDROP_CATEGORIES = [
  'perp_dex',
  'dex_or_defi',
  'testnet',
  'quests',
  'points_program',
  'node',
  'nft',
  'wallet_or_app',
  'other',
] as const;
export type AirdropCategory = (typeof AIRDROP_CATEGORIES)[number];

/** Where an airdrop is: still to farm, snapshot announced, claim open, over. */
export const AIRDROP_STATUSES = ['farming', 'snapshot', 'claim', 'ended'] as const;
export type AirdropStatus = (typeof AIRDROP_STATUSES)[number];

export const AIRDROP_COSTS = ['free', 'low', 'medium', 'high'] as const;
export type AirdropCost = (typeof AIRDROP_COSTS)[number];

/** What a post is mainly about. */
export const POST_KINDS = ['new_airdrop', 'airdrop_update', 'claim_or_tge', 'market_or_trading', 'other'] as const;
export type PostKind = (typeof POST_KINDS)[number];

/** A post of a curated channel. */
export interface FeedPost {
  /** The post's number in the channel: grows with time. */
  readonly id: number;
  readonly postedAt: Date;
  /** Plain text, links written out. Empty for a post with only media. */
  readonly text: string;
  /** Public link to the post. */
  readonly url: string;
  /** The post it answers, if any: the channel's author replies to a post to update it. */
  readonly replyTo: number | null;
  /** The post's first image, or the one of the page it links to, on Telegram's servers (ADR 0066). */
  readonly imageUrl: string | null;
}

/** A public channel whose posts are read in pages, newest first. */
export interface CuratedFeedProvider extends Provider {
  /** The channel, e.g. `telegram:tavernacacciatori`. */
  readonly source: string;
  /**
   * The newest posts, or those before the post number given; empty past the oldest one.
   * Provider failures throw.
   */
  page(before?: number): Promise<FeedPost[]>;
}

export interface AirdropDeadline {
  readonly what: string;
  /** A day, `2026-12-31`. */
  readonly date: string;
}

/** An airdrop project as a post describes it. Only what the post says; unknown fields are null or empty. */
export interface ExtractedProject {
  readonly name: string;
  readonly ticker: string | null;
  readonly category: AirdropCategory;
  readonly chains: readonly string[];
  /** Null when the post does not say. */
  readonly status: AirdropStatus | null;
  readonly raisedUsd: DecimalString | null;
  readonly backers: readonly string[];
  readonly cost: AirdropCost | null;
  /** Concrete actions, short. */
  readonly tasks: readonly string[];
  readonly deadlines: readonly AirdropDeadline[];
  /** https links of the post about the project. */
  readonly links: readonly string[];
  /** Why the author finds it interesting, one sentence. */
  readonly why: string;
}

/**
 * What a project is to the reader of the post (A7): something to do now to earn an airdrop (farm,
 * register, claim), news about it (a date, tokenomics, points given out), or not an airdrop at all
 * (a promotion, a trading contest with fixed prizes, a refund, a shutdown, the author's own tools).
 */
export const PROJECT_ROLES = ['opportunity', 'news', 'not_an_airdrop'] as const;
export type ProjectRole = (typeof PROJECT_ROLES)[number];

/** A project as the model read it in a post. */
export interface ReadProject extends ExtractedProject {
  readonly role: ProjectRole;
}

export interface PostExtraction {
  readonly kind: PostKind;
  /** One sentence: what the post says. */
  readonly summary: string;
  readonly projects: readonly ReadProject[];
}

export interface ExtractionRequest {
  readonly text: string;
  readonly postedAt: Date;
  /** Names of the cards already in the catalog, so the same project keeps the same name. */
  readonly knownProjects: readonly string[];
}

/**
 * Reads a post with a language model (ADR 0037): only public text goes to it. Provider failures
 * throw; an answer that does not fit the schema is an invalid response.
 */
export interface AirdropExtractor extends Provider {
  extract(request: ExtractionRequest): Promise<PostExtraction>;
}
