import type { FeedPost, LeftOutReason, NewsStoryDraft, RecentStory, StoredImage } from '@defigents/core';
import { and, asc, count, desc, eq, gte, isNotNull, isNull, max, sql, type SQL } from 'drizzle-orm';
import type { Database, Transaction } from './client.ts';
import { newsImages, newsPosts, newsSources, newsStories } from './schema/index.ts';

/**
 * The worker's side of the news (ADR 0066): the posts of the channels and the stories made of them.
 * Global tables, written only through the definer functions of migration 0181.
 */
type Executor = Database | Transaction;

/** Whether a source is read and shown: neither turned off nor taken away. */
export const newsSourceOn = (): SQL | undefined => and(eq(newsSources.enabled, true), isNull(newsSources.removedAt));

/** The channels to read, e.g. `telegram:cointelegraph`. */
export async function enabledNewsSources(db: Executor): Promise<string[]> {
  const rows = await db
    .select({ source: newsSources.source })
    .from(newsSources)
    .where(newsSourceOn())
    .orderBy(asc(newsSources.source));
  return rows.map((row) => row.source);
}

/** Adds a channel, or brings back one taken away, turned on; its name is written as the channel does. */
export async function addNewsSource(db: Executor, source: string, title: string): Promise<void> {
  await db.execute(sql`SELECT app.news_add_source(${source}, ${title})`);
}

/** Turns a channel on or off; false when it is not in the list. */
export async function turnNewsSource(db: Executor, source: string, enabled: boolean): Promise<boolean> {
  const result = await db.execute<{ done: boolean }>(sql`SELECT app.news_turn_source(${source}, ${enabled}) AS done`);
  return result.rows[0]?.done ?? false;
}

/** Takes a channel away from the list, its posts stay; false when it is not in the list. */
export async function removeNewsSource(db: Executor, source: string): Promise<boolean> {
  const result = await db.execute<{ done: boolean }>(sql`SELECT app.news_remove_source(${source}) AS done`);
  return result.rows[0]?.done ?? false;
}

/** The number of the newest post stored from a source; null when none is. */
export async function newestNewsPost(db: Executor, source: string): Promise<number | null> {
  const [row] = await db
    .select({ id: max(newsPosts.postId) })
    .from(newsPosts)
    .where(eq(newsPosts.source, source));
  return row?.id ?? null;
}

/** Stores the posts not stored yet; returns how many. */
export async function recordNewsPosts(db: Executor, source: string, posts: readonly FeedPost[]): Promise<number> {
  if (posts.length === 0) return 0;
  const payload = posts.map((p) => ({
    id: p.id,
    posted_at: p.postedAt.toISOString(),
    text: p.text,
    url: p.url,
    image_url: p.imageUrl,
  }));
  const result = await db.execute<{ written: number }>(
    sql`SELECT app.news_record_posts(${source}, ${JSON.stringify(payload)}::jsonb) AS written`,
  );
  return result.rows[0]?.written ?? 0;
}

export interface PendingNewsPost {
  readonly source: string;
  readonly id: number;
  readonly postedAt: Date;
  readonly text: string;
}

/** Posts of the channels that are on, waiting to be read, oldest first: a story is told by its first post. */
export async function pendingNewsPosts(db: Executor, limit: number): Promise<PendingNewsPost[]> {
  const p = newsPosts;
  return db
    .select({ source: p.source, id: p.postId, postedAt: p.postedAt, text: p.text })
    .from(p)
    .innerJoin(newsSources, eq(newsSources.source, p.source))
    .where(and(eq(p.state, 'pending'), newsSourceOn()))
    .orderBy(asc(p.postedAt), asc(p.source), asc(p.postId))
    .limit(limit);
}

/** The stories told since a moment, newest first. */
export async function recentNewsStories(db: Executor, since: Date, limit: number): Promise<RecentStory[]> {
  const s = newsStories;
  return db
    .select({ id: s.id, title: s.title, summary: s.summary })
    .from(s)
    .where(gte(s.lastPostedAt, since))
    .orderBy(desc(s.lastPostedAt))
    .limit(limit);
}

/** How many posts the language model read since a moment. */
export async function newsModelReads(db: Executor, since: Date): Promise<number> {
  const [row] = await db
    .select({ n: count() })
    .from(newsPosts)
    .where(and(eq(newsPosts.byModel, true), gte(newsPosts.readAt, since)));
  return row?.n ?? 0;
}

export interface NewsPostRef {
  readonly source: string;
  readonly id: number;
}

export async function leaveOutNewsPost(
  db: Executor,
  post: NewsPostRef,
  reason: LeftOutReason,
  byModel: boolean,
): Promise<void> {
  await db.execute(sql`SELECT app.news_leave_out(${post.source}, ${post.id}, ${reason}, ${byModel})`);
}

/** Keeps a post in the story given, or in a new one; the story's id, null when it was no longer waiting. */
export async function keepNewsPost(
  db: Executor,
  post: NewsPostRef,
  storyId: string | null,
  story: NewsStoryDraft,
): Promise<string | null> {
  const result = await db.execute<{ story: string | null }>(
    sql`SELECT app.news_keep(${post.source}, ${post.id}, ${storyId}, ${JSON.stringify(story)}::jsonb) AS story`,
  );
  return result.rows[0]?.story ?? null;
}

export async function recordNewsFailure(
  db: Executor,
  post: NewsPostRef,
  error: string,
  maxAttempts: number,
): Promise<void> {
  await db.execute(sql`SELECT app.news_record_failure(${post.source}, ${post.id}, ${error}, ${maxAttempts})`);
}

export interface MissingNewsImage extends NewsPostRef {
  readonly url: string;
}

/** The pictures of the kept posts since a moment that were not looked at yet, newest first. */
export async function missingNewsImages(db: Executor, since: Date, limit: number): Promise<MissingNewsImage[]> {
  const p = newsPosts;
  const i = newsImages;
  const rows = await db
    .select({ source: p.source, id: p.postId, url: p.imageUrl })
    .from(p)
    .leftJoin(i, and(eq(i.source, p.source), eq(i.postId, p.postId)))
    .where(and(eq(p.state, 'kept'), gte(p.postedAt, since), isNotNull(p.imageUrl), isNull(i.source)))
    .orderBy(desc(p.postedAt))
    .limit(limit);
  return rows.flatMap(({ url, ...post }) => (url === null ? [] : [{ ...post, url }]));
}

/** Stores the picture of a post; `null` for one that cannot be used. */
export async function recordNewsImage(db: Executor, post: NewsPostRef, image: StoredImage | null): Promise<void> {
  const bytes = image === null ? null : Buffer.from(image.bytes);
  await db.execute(sql`SELECT app.news_record_image(${post.source}, ${post.id}, ${image?.mime ?? null}, ${bytes})`);
}

/** Forgets the pictures stored before the days given; returns how many. */
export async function forgetNewsImages(db: Executor, days: number): Promise<number> {
  const result = await db.execute<{ gone: number }>(sql`SELECT app.news_forget_images(${days}) AS gone`);
  return result.rows[0]?.gone ?? 0;
}
