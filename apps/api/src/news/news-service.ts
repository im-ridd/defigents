import {
  newsLeftOutReason,
  newsTopic,
  type NewsImageRef,
  type NewsResponse,
  type NewsSourceLink,
  type NewsStoryView,
} from '@defigents/api-contract';
import { frontPage, NEWS_IMPORTANCES, type FrontPageStory } from '@defigents/core';
import type { SessionContext } from '../auth/session.ts';
import { NotFoundError } from '../errors.ts';
import type { LeftOutRow, NewsPostRow, NewsRepository, NewsStoryRow } from './news-repository.ts';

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

const TELEGRAM = 'telegram:';

export interface NewsServiceDeps {
  readonly repository: Pick<NewsRepository, 'stories' | 'leftOut' | 'waiting' | 'channels' | 'image'>;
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
    image: pictured ? { channel: pictured.source.slice(TELEGRAM.length), postId: pictured.postId } : null,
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

/** The news of the channels (ADR 0066), only for the platform's own account until they open to everyone. */
export class NewsService {
  readonly #deps: NewsServiceDeps;
  readonly #now: () => Date;

  constructor(deps: NewsServiceDeps) {
    this.#deps = deps;
    this.#now = deps.now ?? (() => new Date());
  }

  async read({ userId }: SessionContext): Promise<NewsResponse> {
    await this.#operatorOnly(userId);
    const { repository } = this.#deps;
    const now = this.#now();
    const before = (ms: number): Date => new Date(now.getTime() - ms);
    const [stories, leftOut, waiting, channels] = await Promise.all([
      repository.stories(before(STORIES_MS), MOST_STORIES),
      repository.leftOut(before(LEFT_OUT_MS), MOST_LEFT_OUT, LEFT_OUT_READ),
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

  async image({ userId }: SessionContext, { channel, postId }: NewsImageRef): Promise<{ mime: string; bytes: Buffer }> {
    await this.#operatorOnly(userId);
    const image = await this.#deps.repository.image(`${TELEGRAM}${channel}`, postId);
    if (!image) throw new NotFoundError();
    return { mime: image.mime, bytes: Buffer.from(image.bytes) };
  }

  async #operatorOnly(userId: string): Promise<void> {
    if (!(await this.#deps.isOperator(userId))) throw new NotFoundError();
  }
}
