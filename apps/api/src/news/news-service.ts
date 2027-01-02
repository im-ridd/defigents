import {
  MOST_NEWS_SOURCES,
  newsLeftOutReason,
  newsTopic,
  type NewsChannelPreview,
  type NewsImageRef,
  type NewsResponse,
  type NewsSourceLink,
  type NewsSourcesResponse,
  type NewsStoryView,
} from '@defigents/api-contract';
import { frontPage, NEWS_IMPORTANCES, type FrontPageStory } from '@defigents/core';
import type { SessionContext } from '../auth/session.ts';
import { ChannelUnreadableError, NewsSourcesFullError, NotFoundError } from '../errors.ts';
import type { ChannelChecker } from './channel-checker.ts';
import type { LeftOutRow, NewsPostRow, NewsRepository, NewsSourceRow, NewsStoryRow } from './news-repository.ts';

const DAY_MS = 86_400_000;
/** The stories listed: three days of them, about fifteen a day with the first four channels. */
const STORIES_MS = 3 * DAY_MS;
const MOST_STORIES = 150;
/** The posts left out: the last day, with the start of their text. */
const LEFT_OUT_MS = DAY_MS;
const MOST_LEFT_OUT = 100;
const LEFT_OUT_TEXT = 200;
/** Read a little longer: the links in it are dropped. */
const LEFT_OUT_READ = 2 * LEFT_OUT_TEXT;
const LINK = /\(?https?:\S*/g;

/** The posts counted for each channel. */
const WEEK_MS = 7 * DAY_MS;

const TELEGRAM = 'telegram:';
const sourceOf = (channel: string): string => `${TELEGRAM}${channel}`;
const channelOf = (source: string): string => source.slice(TELEGRAM.length);
const sameName = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

export interface NewsServiceDeps {
  readonly repository: Pick<
    NewsRepository,
    'stories' | 'leftOut' | 'waiting' | 'channels' | 'image' | 'sources' | 'add' | 'turn' | 'remove'
  >;
  readonly checker: ChannelChecker;
  /** Has the worker read the channels now, not at the next quarter of an hour. */
  readonly readNow?: (() => Promise<void>) | undefined;
  readonly isOperator: (userId: string) => Promise<boolean>;
  readonly now?: () => Date;
}

const linkOf = ({ sourceTitle, url, postedAt }: NewsPostRow): NewsSourceLink => ({
  title: sourceTitle,
  url,
  postedAt: postedAt.toISOString(),
});

function storyView(row: NewsStoryRow): NewsStoryView {
  const { posts, topic, reach, lastPostedAt, coins, ...story } = row;
  const pictured = posts.find((post) => post.hasImage);
  return {
    ...story,
    topic: newsTopic.parse(topic),
    reach: reach === 'world' ? 'world' : 'crypto',
    coins: [...coins],
    lastPostedAt: lastPostedAt.toISOString(),
    image: pictured ? { channel: channelOf(pictured.source), postId: pictured.postId } : null,
    sources: posts.map(linkOf),
  };
}

const frontPageStory = (row: NewsStoryRow): FrontPageStory => ({
  id: row.id,
  reach: row.reach === 'world' ? 'world' : 'crypto',
  importance: NEWS_IMPORTANCES.find((importance) => importance === row.importance) ?? 1,
  sources: new Set(row.posts.map((post) => post.source)).size,
  lastPostedAt: row.lastPostedAt,
  hasImage: row.posts.some((post) => post.hasImage),
});

const leftOutView = (row: LeftOutRow) => ({
  source: linkOf(row),
  text: row.text.replaceAll(LINK, '').trim().slice(0, LEFT_OUT_TEXT),
  reason: newsLeftOutReason.parse(row.reason),
});

const sourceView = ({ source, title, enabled, kept, leftOut, lastPostedAt }: NewsSourceRow) => ({
  channel: channelOf(source),
  title,
  enabled,
  week: { kept, leftOut },
  lastPostedAt: lastPostedAt?.toISOString() ?? null,
});

/** The news of the channels (ADR 0066), for every account; the channels are chosen by the platform's own one alone. */
export class NewsService {
  readonly #deps: NewsServiceDeps;
  readonly #now: () => Date;

  constructor(deps: NewsServiceDeps) {
    this.#deps = deps;
    this.#now = deps.now ?? (() => new Date());
  }

  /** The posts left out, advertising and scams among them, are only for who can correct the reading: the operator. */
  async read({ userId }: SessionContext): Promise<NewsResponse> {
    const { repository, isOperator } = this.#deps;
    const now = this.#now();
    const before = (ms: number): Date => new Date(now.getTime() - ms);
    const leftOutPosts = async (): Promise<readonly LeftOutRow[]> =>
      (await isOperator(userId)) ? repository.leftOut(before(LEFT_OUT_MS), MOST_LEFT_OUT, LEFT_OUT_READ) : [];
    const [stories, leftOut, waiting, channels] = await Promise.all([
      repository.stories(before(STORIES_MS), MOST_STORIES),
      leftOutPosts(),
      repository.waiting(),
      repository.channels(),
    ]);
    return {
      front: frontPage(stories.map(frontPageStory), now).map((story) => story.id),
      stories: stories.map(storyView),
      leftOut: leftOut.map(leftOutView),
      waiting,
      channels,
    };
  }

  async image({ channel, postId }: NewsImageRef): Promise<{ mime: string; bytes: Buffer }> {
    const image = await this.#deps.repository.image(sourceOf(channel), postId);
    if (!image) throw new NotFoundError();
    return { mime: image.mime, bytes: Buffer.from(image.bytes) };
  }

  /** The channels of the list, on or off. */
  async sources({ userId }: SessionContext): Promise<NewsSourcesResponse> {
    await this.#operatorOnly(userId);
    return this.#sources();
  }

  /** What a channel writes, before it is added. */
  async preview({ userId }: SessionContext, channel: string): Promise<NewsChannelPreview> {
    await this.#operatorOnly(userId);
    const [seen, { sources }] = await Promise.all([this.#check(channel), this.#sources()]);
    return { ...seen, added: sources.some((source) => sameName(source.channel, seen.channel)) };
  }

  /** Adds a channel that can be read, checked again here: the page's word is not enough. */
  async add({ userId }: SessionContext, channel: string): Promise<NewsSourcesResponse> {
    await this.#operatorOnly(userId);
    const [seen, { sources }] = await Promise.all([this.#check(channel), this.#sources()]);
    const others = sources.filter((source) => !sameName(source.channel, seen.channel));
    if (others.length >= MOST_NEWS_SOURCES) throw new NewsSourcesFullError();
    await this.#deps.repository.add(sourceOf(seen.channel), seen.title);
    await this.#deps.readNow?.();
    return this.#sources();
  }

  async turn({ userId }: SessionContext, channel: string, enabled: boolean): Promise<NewsSourcesResponse> {
    await this.#operatorOnly(userId);
    if (!(await this.#deps.repository.turn(sourceOf(channel), enabled))) throw new NotFoundError();
    if (enabled) await this.#deps.readNow?.();
    return this.#sources();
  }

  async remove({ userId }: SessionContext, channel: string): Promise<NewsSourcesResponse> {
    await this.#operatorOnly(userId);
    if (!(await this.#deps.repository.remove(sourceOf(channel)))) throw new NotFoundError();
    return this.#sources();
  }

  async #sources(): Promise<NewsSourcesResponse> {
    const rows = await this.#deps.repository.sources(new Date(this.#now().getTime() - WEEK_MS));
    return { sources: rows.map(sourceView) };
  }

  async #check(channel: string): Promise<Omit<NewsChannelPreview, 'added'>> {
    const seen = await this.#deps.checker.preview(channel);
    if (seen.status === 'unreadable') throw new ChannelUnreadableError();
    const { title, posts } = seen;
    return { channel: seen.channel, title, posts };
  }

  async #operatorOnly(userId: string): Promise<void> {
    if (!(await this.#deps.isOperator(userId))) throw new NotFoundError();
  }
}
