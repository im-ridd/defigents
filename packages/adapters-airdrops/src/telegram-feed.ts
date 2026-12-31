import type { ChannelPreview, ChannelPreviewProvider, CuratedFeedProvider, FeedPost } from '@defigents/core';
import { ProviderError, type HttpClient } from '@defigents/providers';
import { channelNames, isChannelPage, parsePosts } from './telegram-html.ts';

export const TELEGRAM_PREVIEW_URL = 'https://t.me/s';

const CHANNEL_NAME = /^\w{5,32}$/;

/** A page of a channel as HTML; anything else Telegram answers is a failure. */
async function channelPage(http: HttpClient, channel: string, query = ''): Promise<string> {
  if (!CHANNEL_NAME.test(channel)) throw new Error('Invalid Telegram channel name');
  const html = await http.text({ url: `${TELEGRAM_PREVIEW_URL}/${channel}${query}` });
  if (!isChannelPage(html)) throw new ProviderError(http.service, 'invalid-response', 'not a channel page');
  return html;
}

const newestFirst = (posts: readonly FeedPost[]): FeedPost[] => posts.toSorted((a, b) => b.id - a.id);

/**
 * A public Telegram channel read from its web preview (ADR 0037): free, no account, newest page
 * first, older pages with `?before=<post number>`.
 */
export class TelegramChannelFeed implements CuratedFeedProvider {
  readonly id = 'telegram-preview';
  readonly source: string;
  readonly #channel: string;
  readonly #http: HttpClient;

  constructor(options: { readonly channel: string; readonly http: HttpClient }) {
    if (!CHANNEL_NAME.test(options.channel)) throw new Error('Invalid Telegram channel name');
    this.#channel = options.channel;
    this.#http = options.http;
    this.source = `telegram:${options.channel}`;
  }

  async page(before?: number): Promise<FeedPost[]> {
    const query = before === undefined ? '' : `?before=${String(before)}`;
    const html = await channelPage(this.#http, this.#channel, query);
    const posts = parsePosts(html, this.#channel);
    // Newest first, and never a post at or after the one asked for.
    return newestFirst(posts.filter((p) => before === undefined || p.id < before));
  }
}

/** Any public Telegram channel, looked at once before it is added to the news (ADR 0066). */
export class TelegramChannelPreviews implements ChannelPreviewProvider {
  readonly id = 'telegram-preview';
  readonly #http: HttpClient;

  constructor(options: { readonly http: HttpClient }) {
    this.#http = options.http;
  }

  async preview(channel: string): Promise<ChannelPreview> {
    const html = await channelPage(this.#http, channel);
    const names = channelNames(html);
    const name = names.channel ?? channel;
    return { channel: name, title: names.title ?? name, posts: newestFirst(parsePosts(html, name)) };
  }
}
