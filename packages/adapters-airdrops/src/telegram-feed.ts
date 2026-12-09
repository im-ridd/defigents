import type { CuratedFeedProvider, FeedPost } from '@defigents/core';
import { ProviderError, type HttpClient } from '@defigents/providers';
import { isChannelPage, parsePosts } from './telegram-html.ts';

export const TELEGRAM_PREVIEW_URL = 'https://t.me/s';

const CHANNEL_NAME = /^\w{5,32}$/;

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
    const html = await this.#http.text({ url: `${TELEGRAM_PREVIEW_URL}/${this.#channel}${query}` });
    if (!isChannelPage(html)) throw new ProviderError(this.#http.service, 'invalid-response', 'not a channel page');
    const posts = parsePosts(html, this.#channel);
    // Newest first, and never a post at or after the one asked for.
    return posts.filter((p) => before === undefined || p.id < before).toSorted((a, b) => b.id - a.id);
  }
}
