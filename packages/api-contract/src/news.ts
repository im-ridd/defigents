import { z } from 'zod';
import { isoDate, uuid } from './common.ts';

/**
 * The news (ADR 0066): facts told by public Telegram channels, sorted by a language model. For the
 * platform's own account only, until the rights on the channels' pictures are cleared.
 */

export const newsTopic = z.enum(['market', 'regulation', 'security', 'projects', 'economy']);
export type NewsTopicName = z.infer<typeof newsTopic>;

export const newsLeftOutReason = z.enum([
  'automatic',
  'no_text',
  'promotion',
  'opinion',
  'analysis',
  'chatter',
  'off_topic',
  'unreliable',
]);
export type NewsLeftOutReason = z.infer<typeof newsLeftOutReason>;

/** A public channel's name, as in `t.me/<name>`. */
export const newsChannelName = z.string().regex(/^\w{5,32}$/);

/** A picture of ours: `GET /news/images/:channel/:postId`. */
export const newsImageParams = z.object({
  channel: newsChannelName,
  postId: z.coerce.number().int().positive().max(2_147_483_647),
});
export type NewsImageRef = z.infer<typeof newsImageParams>;

export const newsSourceLink = z.object({
  /** The channel's name, e.g. `Cointelegraph`. */
  title: z.string(),
  /** The post on Telegram. */
  url: z.string(),
  postedAt: isoDate,
});
export type NewsSourceLink = z.infer<typeof newsSourceLink>;

export const newsStoryView = z.object({
  id: uuid,
  title: z.string(),
  summary: z.string(),
  topic: newsTopic,
  /** `world`: a fact from outside crypto of the greatest importance. */
  reach: z.enum(['crypto', 'world']),
  /** 1 minor, 2 worth knowing, 3 a front page. */
  importance: z.number().int().min(1).max(3),
  /** Tickers of the coins named. */
  coins: z.array(z.string()),
  lastPostedAt: isoDate,
  image: z.object({ channel: z.string(), postId: z.number().int() }).nullable(),
  /** The posts that told it, the first one first. */
  sources: z.array(newsSourceLink),
});
export type NewsStoryView = z.infer<typeof newsStoryView>;

export const newsLeftOutView = z.object({
  source: newsSourceLink,
  /** How the post starts; empty for a picture alone. */
  text: z.string(),
  reason: newsLeftOutReason,
});
export type NewsLeftOutView = z.infer<typeof newsLeftOutView>;

export const newsResponse = z.object({
  /** The stories of the front page, the main one first. */
  front: z.array(uuid),
  /** The stories of the last days, newest first, those of the front page included. */
  stories: z.array(newsStoryView),
  /** The posts of the last day that are not in the news, newest first. */
  leftOut: z.array(newsLeftOutView),
  /** Posts still to be read. */
  waiting: z.number().int(),
  /** The channels read. */
  channels: z.array(z.string()),
});
export type NewsResponse = z.infer<typeof newsResponse>;

/** At most this many channels: the language model reads for free only so many posts a day. */
export const MOST_NEWS_SOURCES = 20;

export const newsChannelParams = z.object({ channel: newsChannelName });
export type NewsChannelBody = z.infer<typeof newsChannelParams>;

export const newsSourceView = z.object({
  /** Its name in `t.me/<name>`. */
  channel: z.string(),
  title: z.string(),
  /** Off: neither read nor shown. */
  enabled: z.boolean(),
  /** What became of its posts of the last 7 days. */
  week: z.object({ kept: z.number().int(), leftOut: z.number().int() }),
  lastPostedAt: isoDate.nullable(),
});
export type NewsSourceView = z.infer<typeof newsSourceView>;

export const newsSourcesResponse = z.object({ sources: z.array(newsSourceView) });
export type NewsSourcesResponse = z.infer<typeof newsSourcesResponse>;

/** A channel as it is now, before it is added. */
export const newsChannelPreview = z.object({
  /** As the channel writes it. */
  channel: z.string(),
  title: z.string(),
  /** Whether it is in the list already. */
  added: z.boolean(),
  /** Its latest posts, newest first, with the start of their text. */
  posts: z.array(z.object({ text: z.string(), url: z.string(), postedAt: isoDate, hasImage: z.boolean() })),
});
export type NewsChannelPreview = z.infer<typeof newsChannelPreview>;

export const newsSourceTurnBody = z.object({ enabled: z.boolean() });
export type NewsSourceTurnBody = z.infer<typeof newsSourceTurnBody>;
