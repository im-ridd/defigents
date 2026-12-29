import type { StoredImage } from '@defigents/core';
import { schema, type Database } from '@defigents/db';
import { and, asc, count, desc, eq, gte, inArray, isNotNull, sql } from 'drizzle-orm';

const { newsImages, newsPosts, newsSources, newsStories } = schema;

/** A post that told a story, or was left out. */
export interface NewsPostRow {
  readonly source: string;
  readonly sourceTitle: string;
  readonly postId: number;
  readonly url: string;
  readonly postedAt: Date;
}

export interface NewsStoryRow {
  readonly id: string;
  readonly title: string;
  readonly summary: string;
  readonly topic: string;
  readonly reach: string;
  readonly importance: number;
  readonly coins: readonly string[];
  readonly lastPostedAt: Date;
  /** The posts that told it, the first one first. */
  readonly posts: readonly (NewsPostRow & { readonly hasImage: boolean })[];
}

export interface LeftOutRow extends NewsPostRow {
  readonly text: string;
  readonly reason: string;
}

const postColumns = {
  source: newsPosts.source,
  sourceTitle: newsSources.title,
  postId: newsPosts.postId,
  url: newsPosts.url,
  postedAt: newsPosts.postedAt,
};

/** Reads the news (ADR 0066): global tables of public text and pictures, written by the worker. */
export class NewsRepository {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  /** The stories told since a moment, newest first. */
  async stories(since: Date, limit: number): Promise<NewsStoryRow[]> {
    const s = newsStories;
    const stories = await this.#db
      .select({
        id: s.id,
        title: s.title,
        summary: s.summary,
        topic: s.topic,
        reach: s.reach,
        importance: s.importance,
        coins: s.coins,
        lastPostedAt: s.lastPostedAt,
      })
      .from(s)
      .where(gte(s.lastPostedAt, since))
      .orderBy(desc(s.lastPostedAt), asc(s.id))
      .limit(limit);
    const posts = await this.#postsOf(stories.map((story) => story.id));
    return stories.map((story) => ({ ...story, posts: posts.get(story.id) ?? [] }));
  }

  async #postsOf(ids: readonly string[]): Promise<Map<string, NewsStoryRow['posts'][number][]>> {
    const byStory = new Map<string, NewsStoryRow['posts'][number][]>();
    if (ids.length === 0) return byStory;
    const rows = await this.#db
      .select({ ...postColumns, storyId: newsPosts.storyId, hasImage: sql<boolean>`${newsImages.mime} IS NOT NULL` })
      .from(newsPosts)
      .innerJoin(newsSources, eq(newsSources.source, newsPosts.source))
      .leftJoin(newsImages, and(eq(newsImages.source, newsPosts.source), eq(newsImages.postId, newsPosts.postId)))
      .where(inArray(newsPosts.storyId, [...ids]))
      .orderBy(asc(newsPosts.postedAt), asc(newsPosts.source), asc(newsPosts.postId));
    for (const { storyId, ...post } of rows) {
      if (storyId !== null) byStory.set(storyId, [...(byStory.get(storyId) ?? []), post]);
    }
    return byStory;
  }

  /** The posts left out since a moment with the start of their text, newest first. */
  async leftOut(since: Date, limit: number, textLength: number): Promise<LeftOutRow[]> {
    const rows = await this.#db
      .select({
        ...postColumns,
        text: sql<string>`left(${newsPosts.text}, ${textLength})`,
        reason: newsPosts.reason,
      })
      .from(newsPosts)
      .innerJoin(newsSources, eq(newsSources.source, newsPosts.source))
      .where(and(eq(newsPosts.state, 'left_out'), gte(newsPosts.postedAt, since)))
      .orderBy(desc(newsPosts.postedAt), asc(newsPosts.source), asc(newsPosts.postId))
      .limit(limit);
    return rows.map(({ reason, ...row }) => ({ ...row, reason: reason ?? '' }));
  }

  async waiting(): Promise<number> {
    const [row] = await this.#db.select({ n: count() }).from(newsPosts).where(eq(newsPosts.state, 'pending'));
    return row?.n ?? 0;
  }

  /** The names of the channels read. */
  async channels(): Promise<string[]> {
    const rows = await this.#db
      .select({ title: newsSources.title })
      .from(newsSources)
      .where(eq(newsSources.enabled, true))
      .orderBy(asc(newsSources.title));
    return rows.map((row) => row.title);
  }

  async image(source: string, postId: number): Promise<{ mime: string; bytes: StoredImage['bytes'] } | undefined> {
    const [row] = await this.#db
      .select({ mime: newsImages.mime, bytes: newsImages.bytes })
      .from(newsImages)
      .where(and(eq(newsImages.source, source), eq(newsImages.postId, postId), isNotNull(newsImages.bytes)));
    return row?.mime && row.bytes ? { mime: row.mime, bytes: row.bytes } : undefined;
  }
}
