import type {
  NewsImageRef,
  NewsLeftOutReason,
  NewsResponse,
  NewsStoryView,
  NewsTopicName,
  PortfolioResponse,
} from '@defigents/api-contract';

/** The words and the lists of the News tab (ADR 0066). Display only. */

export const TOPIC_LABELS: Readonly<Record<NewsTopicName, string>> = {
  market: 'Market',
  regulation: 'Rules',
  security: 'Security',
  projects: 'Projects',
  economy: 'Economy',
};

export const LEFT_OUT_LABELS: Readonly<Record<NewsLeftOutReason, string>> = {
  automatic: 'Automatic post',
  no_text: 'Only a picture or a video',
  promotion: 'Ad',
  opinion: 'Opinion',
  analysis: 'Price analysis',
  chatter: 'Not news',
  off_topic: 'Off topic',
  unreliable: 'Could not be read well',
};

/** What the list shows: everything, the coins in the portfolio, or one topic. */
export type NewsFilter = 'all' | 'mine' | NewsTopicName;

export const NEWS_FILTERS: readonly { value: NewsFilter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'mine', label: 'My coins' },
  { value: 'market', label: TOPIC_LABELS.market },
  { value: 'regulation', label: TOPIC_LABELS.regulation },
  { value: 'security', label: TOPIC_LABELS.security },
  { value: 'projects', label: TOPIC_LABELS.projects },
  { value: 'economy', label: TOPIC_LABELS.economy },
];

/** Our copy of the picture of a post. */
export const newsImageUrl = ({ channel, postId }: NewsImageRef): string =>
  `/api/news/images/${channel}/${String(postId)}`;

/** The tickers of the coins held, wrapped ones included (`BTC` and `WBTC`). */
export function heldTickers(portfolio: Pick<PortfolioResponse, 'coins' | 'assets'> | undefined): ReadonlySet<string> {
  const held = [...(portfolio?.coins ?? []), ...(portfolio?.assets ?? [])].filter((item) => !item.spam);
  return new Set(held.flatMap(({ symbol }) => (symbol === null ? [] : [symbol.toUpperCase()])));
}

export const isMine = (story: Pick<NewsStoryView, 'coins'>, held: ReadonlySet<string>): boolean =>
  story.coins.some((coin) => held.has(coin));

/**
 * The page: the stories of the front page and the others, newest first. A filter searches them all,
 * without a front page.
 */
export function newsPage(
  { front, stories }: Pick<NewsResponse, 'front' | 'stories'>,
  filter: NewsFilter,
  held: ReadonlySet<string>,
): { front: NewsStoryView[]; rest: NewsStoryView[] } {
  if (filter === 'mine') return { front: [], rest: stories.filter((story) => isMine(story, held)) };
  if (filter !== 'all') return { front: [], rest: stories.filter((story) => story.topic === filter) };
  const byId = new Map(stories.map((story) => [story.id, story]));
  const leading = new Set(front);
  return {
    front: front.flatMap((id) => byId.get(id) ?? []),
    rest: stories.filter((story) => !leading.has(story.id)),
  };
}

const dayName = new Intl.DateTimeFormat('en-US', { weekday: 'long', day: 'numeric', month: 'short' });

/** "Today", "Yesterday", "Sunday, Dec 27". */
export function newsDay(iso: string, now: Date): string {
  const date = new Date(iso);
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (date.toDateString() === now.toDateString()) return 'Today';
  return date.toDateString() === yesterday.toDateString() ? 'Yesterday' : dayName.format(date);
}

/** The stories under the name of their day, in the order given. */
export function byDay(stories: readonly NewsStoryView[], now: Date): { day: string; stories: NewsStoryView[] }[] {
  const days: { day: string; stories: NewsStoryView[] }[] = [];
  for (const story of stories) {
    const day = newsDay(story.lastPostedAt, now);
    const last = days.at(-1);
    if (last?.day === day) last.stories.push(story);
    else days.push({ day, stories: [story] });
  }
  return days;
}

/** Who told it: "Cointelegraph", "Cointelegraph + 2". */
export function toldBy({ sources }: Pick<NewsStoryView, 'sources'>): string {
  const names = [...new Set(sources.map((source) => source.title))];
  return names.length > 1 ? `${names[0] ?? ''} + ${String(names.length - 1)}` : (names[0] ?? '');
}
