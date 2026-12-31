import type { FeedPost } from '../airdrops/model.ts';
import type { StoredImage } from '../images.ts';
import type { Provider } from '../portfolio/ports.ts';

/**
 * News read from public channels (ADR 0066). A language model reads each post and answers only with
 * what it is; what is kept, and which story it belongs to, is decided here.
 */

/** What a post is. Only `news` can be kept. */
export const NEWS_VERDICTS = ['news', 'promotion', 'opinion', 'analysis', 'chatter'] as const;
export type NewsVerdict = (typeof NEWS_VERDICTS)[number];

/** Whom a fact matters to: crypto, the whole world (a war, a rate decision), or neither. */
export const NEWS_REACHES = ['crypto', 'world', 'other'] as const;
export type NewsReach = (typeof NEWS_REACHES)[number];

export const NEWS_TOPICS = ['market', 'regulation', 'security', 'projects', 'economy'] as const;
export type NewsTopic = (typeof NEWS_TOPICS)[number];

/** 1 minor, 2 worth knowing, 3 a front page. */
export const NEWS_IMPORTANCES = [1, 2, 3] as const;
export type NewsImportance = (typeof NEWS_IMPORTANCES)[number];

/** Why a post is not in the news: every one that is left out says it. */
export const LEFT_OUT_REASONS = [
  /** A post a program writes again and again: a price passed, the trending coins. */
  'automatic',
  /** Only an image or a video. */
  'no_text',
  'promotion',
  'opinion',
  'analysis',
  'chatter',
  /** A fact, but neither about crypto nor of great importance for the whole world. */
  'off_topic',
  /** The model wrote a figure the post does not have, or no title. */
  'unreliable',
] as const;
export type LeftOutReason = (typeof LEFT_OUT_REASONS)[number];

/** A story already in the news, as the model and the check on doubles see it. */
export interface RecentStory {
  readonly id: string;
  readonly title: string;
  readonly summary: string;
}

/** What the model answers about a post. */
export interface NewsReading {
  readonly verdict: NewsVerdict;
  readonly reach: NewsReach;
  readonly topic: NewsTopic;
  readonly importance: NewsImportance;
  readonly title: string;
  readonly summary: string;
  /** Tickers of the coins named, e.g. `BTC`. */
  readonly coins: readonly string[];
  /** The recent story that tells the same fact, if any. */
  readonly sameAs: string | null;
}

export interface NewsRequest {
  readonly text: string;
  readonly postedAt: Date;
  readonly recent: readonly RecentStory[];
}

/**
 * Reads a post with a language model: only public text goes to it. Provider failures throw; an
 * answer that does not fit the schema is an invalid response.
 */
export interface NewsReader extends Provider {
  read(request: NewsRequest): Promise<NewsReading>;
}

/**
 * Copies the picture of a post from the channel's servers, where it does not last. A picture that
 * is gone, too big or not an image is a `rejected` or `invalid-response` failure: not worth asking again.
 */
export interface NewsImageProvider extends Provider {
  image(url: string): Promise<StoredImage>;
}

/** A public channel as its page shows it now. */
export interface ChannelPreview {
  /** The channel's name as it writes it, e.g. `WatcherGuru`: a link may spell it another way. */
  readonly channel: string;
  readonly title: string;
  /** Its latest posts, newest first. */
  readonly posts: readonly FeedPost[];
}

/**
 * Looks at a public channel before it is read for the news. A channel that does not exist, is private
 * or shows no page is an `invalid-response` or `rejected` failure.
 */
export interface ChannelPreviewProvider extends Provider {
  preview(channel: string): Promise<ChannelPreview>;
}

/** A story as it is first written. */
export interface NewsStoryDraft {
  readonly title: string;
  readonly summary: string;
  readonly topic: NewsTopic;
  readonly reach: 'crypto' | 'world';
  readonly importance: NewsImportance;
  readonly coins: readonly string[];
}
