import type { NewsImportance } from './model.ts';

/** What the front page looks at in a story. */
export interface FrontPageStory {
  readonly id: string;
  readonly reach: 'crypto' | 'world';
  readonly importance: NewsImportance;
  /** Channels that told it. */
  readonly sources: number;
  readonly lastPostedAt: Date;
  readonly hasImage: boolean;
}

export const FRONT_PAGE_STORIES = 5;
/** Facts from outside crypto on the front page at most: a big one is often told as several stories. */
const WORLD_STORIES = 1;
/** Older than this, a story is no longer front page: it stays in the list. */
const FRONT_PAGE_HOURS = 48;

const HOUR_MS = 3_600_000;
/** One step of importance is worth 20 hours of freshness, one more source 8, a picture 16. */
const POINTS = { importance: 10, source: 4, image: 8, hour: 0.5 } as const;
const MOST_SOURCES = 3;

const hoursOld = (story: FrontPageStory, now: Date): number =>
  Math.max(0, now.getTime() - story.lastPostedAt.getTime()) / HOUR_MS;

function weight(story: FrontPageStory, now: Date): number {
  const others = Math.min(story.sources, MOST_SOURCES) - 1;
  return (
    story.importance * POINTS.importance +
    others * POINTS.source +
    (story.hasImage ? POINTS.image : 0) -
    hoursOld(story, now) * POINTS.hour
  );
}

/**
 * The stories of the front page, the main one first: the important ones, told by more than one
 * channel, recent and with a picture. The main one, shown large, is the first that has a picture.
 * The model gives the importance only; the order is decided here.
 */
export function frontPage<T extends FrontPageStory>(stories: readonly T[], now: Date): T[] {
  const ranked = stories
    .filter((story) => hoursOld(story, now) <= FRONT_PAGE_HOURS)
    .map((story) => ({ story, points: weight(story, now) }))
    .toSorted((a, b) => b.points - a.points || (a.story.id < b.story.id ? -1 : 1));
  const chosen: T[] = [];
  let world = 0;
  for (const { story } of ranked) {
    if (chosen.length === FRONT_PAGE_STORIES) break;
    if (story.reach === 'world' && ++world > WORLD_STORIES) continue;
    chosen.push(story);
  }
  const main = chosen.find((story) => story.hasImage);
  return main ? [main, ...chosen.filter((story) => story !== main)] : chosen;
}
