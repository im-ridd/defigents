import type { StoredImage } from '@defigents/core';
import { addNewsSource, newsSourceOn, removeNewsSource, schema, turnNewsSource, type Database } from '@defigents/db';
import { and, asc, count, desc, eq, gte, inArray, isNotNull, isNull, max, sql } from 'drizzle-orm';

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

/** A channel of the list, with what became of its posts since a moment. */
export interface NewsSourceRow {
  readonly source: string;
  readonly title: string;
  readonly enabled: boolean;
  readonly kept: number;
  readonly leftOut: number;
  readonly lastPostedAt: Date | null;
}

const postColumns = {
  source: newsPosts.source,
  sourceTitle: newsSources.title,
  postId: newsPosts.postId,
  url: newsPosts.url,
  postedAt: newsPosts.postedAt,
};

/** Reads the news of the channels that are on (ADR 0066), and keeps their list: global tables of public text and pictures. */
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
    // A story only channels turned off or taken away told is not shown.
    return stories.flatMap((story) => {
      const told = posts.get(story.id);
      return told ? [{ ...story, posts: told }] : [];
    });
  }

  async #postsOf(ids: readonly string[]): Promise<Map<string, NewsStoryRow['posts'][number][]>> {
    const byStory = new Map<string, NewsStoryRow['posts'][number][]>();
    if (ids.length === 0) return byStory;
    const rows = await this.#db
      .select({ ...postColumns, storyId: newsPosts.storyId, hasImage: sql<boolean>`${newsImages.mime} IS NOT NULL` })
      .from(newsPosts)
      .innerJoin(newsSources, eq(newsSources.source, newsPosts.source))
      .leftJoin(newsImages, and(eq(newsImages.source, newsPosts.source), eq(newsImages.postId, newsPosts.postId)))
      .where(and(inArray(newsPosts.storyId, [...ids]), newsSourceOn()))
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
      .where(and(eq(newsPosts.state, 'left_out'), gte(newsPosts.postedAt, since), newsSourceOn()))
      .orderBy(desc(newsPosts.postedAt), asc(newsPosts.source), asc(newsPosts.postId))
      .limit(limit);
    return rows.map(({ reason, ...row }) => ({ ...row, reason: reason ?? '' }));
  }

  async waiting(): Promise<number> {
    const [row] = await this.#db
      .select({ n: count() })
      .from(newsPosts)
      .innerJoin(newsSources, eq(newsSources.source, newsPosts.source))
      .where(and(eq(newsPosts.state, 'pending'), newsSourceOn()));
    return row?.n ?? 0;
  }

  /** The names of the channels read. */
  async channels(): Promise<string[]> {
    const rows = await this.#db
      .select({ title: newsSources.title })
      .from(newsSources)
      .where(newsSourceOn())
      .orderBy(asc(newsSources.title));
    return rows.map((row) => row.title);
  }

  /** The channels of the list, on or off, with their posts since a moment. */
  async sources(since: Date): Promise<NewsSourceRow[]> {
    const s = newsSources;
    const p = newsPosts;
    const inState = (state: string) =>
      sql<number>`count(*) FILTER (WHERE ${p.state} = ${state} AND ${gte(p.postedAt, since)})`.mapWith(Number);
    return this.#db
      .select({
        source: s.source,
        title: s.title,
        enabled: s.enabled,
        kept: inState('kept'),
        leftOut: inState('left_out'),
        lastPostedAt: max(p.postedAt),
      })
      .from(s)
      .leftJoin(p, eq(p.source, s.source))
      .where(isNull(s.removedAt))
      .groupBy(s.source)
      .orderBy(asc(sql`lower(${s.title})`), asc(s.source));
  }

  add(source: string, title: string): Promise<void> {
    return addNewsSource(this.#db, source, title);
  }

  turn(source: string, enabled: boolean): Promise<boolean> {
    return turnNewsSource(this.#db, source, enabled);
  }

  remove(source: string): Promise<boolean> {
    return removeNewsSource(this.#db, source);
  }

  async image(source: string, postId: number): Promise<{ mime: string; bytes: StoredImage['bytes'] } | undefined> {
    const [row] = await this.#db
      .select({ mime: newsImages.mime, bytes: newsImages.bytes })
      .from(newsImages)
      .where(and(eq(newsImages.source, source), eq(newsImages.postId, postId), isNotNull(newsImages.bytes)));
    return row?.mime && row.bytes ? { mime: row.mime, bytes: row.bytes } : undefined;
  }
}
