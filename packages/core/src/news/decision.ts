import type { LeftOutReason, NewsReading, NewsRequest, NewsStoryDraft, RecentStory } from './model.ts';

/** The first line of the posts that programs write over and over: their figures are elsewhere in the app. */
const AUTOMATIC: readonly RegExp[] = [
  /^just in\s*:\s*bitcoin hits \$[\d,.]+$/i,
  /^top trending coins\b/i,
  /^market overview\b/i,
  /^crypto fear and greed index\b/i,
  /^etf flows\s*:/i,
  /^ci vediamo live\b/i,
];

const LEADING_SYMBOLS = /^[^\p{L}\p{N}$]+/u;

/** Whether a program wrote the post: told from its first line, without asking the model. */
export function isAutomaticPost(text: string): boolean {
  const first = (text.trim().split('\n')[0] ?? '').replace(LEADING_SYMBOLS, '').trim();
  return AUTOMATIC.some((pattern) => pattern.test(first));
}

const LINK = /\(?https?:\/\/\S+/g;
const HANDLE = /(^|\s)@\w+/g;

/** One line without links nor channel names: a link inside a post can be a scam. */
function cleanLine(text: string, limit: number): string {
  const line = text.replaceAll(LINK, ' ').replaceAll(HANDLE, ' ').replaceAll(/\s+/g, ' ').trim();
  return line.length <= limit ? line : `${line.slice(0, limit - 1).trimEnd()}…`;
}

const TITLE_LIMIT = 140;
const SUMMARY_LIMIT = 500;
const COINS_LIMIT = 8;
const TICKER = /^[A-Z0-9]{2,10}$/;

const NUMBER = /\d+(?:[.,]\d+)*/g;
/** Small whole numbers may be words in the post ("four banks"). */
const SMALL_NUMBER = /^(?:\d|1[0-2])$/;

/** The digits that tell a figure whatever its writing: 500 million, 500,000,000 and 500M are all `5`. */
function significantDigits(figure: string): string {
  let digits = figure.replaceAll(/[.,]/g, '').replace(/^0+/, '');
  while (digits.endsWith('0')) digits = digits.slice(0, -1);
  return digits;
}

function figures(text: string): string[] {
  return [...text.matchAll(NUMBER)].map((match) => match[0]);
}

/** The figures of a text that its source does not have: the model must not add any. */
export function inventedFigures(written: string, source: string): string[] {
  const known = new Set(figures(source).map(significantDigits));
  return figures(written).filter((figure) => !SMALL_NUMBER.test(figure) && !known.has(significantDigits(figure)));
}

const WORD = /[\p{L}\p{N}]+/gu;
const WORD_LENGTH = 3;
const COMMON_WORDS = new Set(
  'the and for with from that this has have had its into over after before says said will new crypto bitcoin btc'.split(
    ' ',
  ),
);

function tellingWords(text: string): Set<string> {
  const words = [...text.toLowerCase().matchAll(WORD)].map((match) => match[0]);
  return new Set(words.filter((word) => word.length >= WORD_LENGTH && !COMMON_WORDS.has(word)));
}

/**
 * Whether two texts can be about the same fact: they share a name or a figure. A check on the model,
 * which finds the doubles.
 */
export function couldBeSameStory(a: string, b: string): boolean {
  const words = tellingWords(b);
  return [...tellingWords(a)].some((word) => words.has(word));
}

export type NewsDecision =
  | { readonly kind: 'left-out'; readonly reason: LeftOutReason }
  /** One more source of a story already there. */
  | { readonly kind: 'same-story'; readonly storyId: string; readonly story: NewsStoryDraft }
  | { readonly kind: 'new-story'; readonly story: NewsStoryDraft };

const leftOut = (reason: LeftOutReason): NewsDecision => ({ kind: 'left-out', reason });

function tickers(coins: readonly string[]): string[] {
  const clean = coins.map((coin) => coin.replace(/^\$/, '').trim().toUpperCase()).filter((coin) => TICKER.test(coin));
  return [...new Set(clean)].slice(0, COINS_LIMIT);
}

/**
 * What happens to a post the model read. Kept: a fact about crypto, or one of the greatest importance
 * for the whole world (the user's rule of 2026-12-29).
 */
export function newsDecision(
  reading: NewsReading,
  post: Pick<NewsRequest, 'text' | 'postedAt'>,
  recent: readonly RecentStory[],
): NewsDecision {
  const { verdict, reach, importance, topic } = reading;
  if (verdict !== 'news') return leftOut(verdict);
  if (reach === 'other' || (reach === 'world' && importance < 3)) return leftOut('off_topic');
  const title = cleanLine(reading.title, TITLE_LIMIT);
  const summary = cleanLine(reading.summary, SUMMARY_LIMIT);
  // "This year" may be written as the year of the post.
  const source = `${post.text} ${String(post.postedAt.getUTCFullYear())}`;
  if (title === '' || inventedFigures(`${title} ${summary}`, source).length > 0) return leftOut('unreliable');
  const story: NewsStoryDraft = { title, summary, topic, reach, importance, coins: tickers(reading.coins) };
  const same = recent.find((candidate) => candidate.id === reading.sameAs);
  if (same && couldBeSameStory(`${title} ${summary}`, `${same.title} ${same.summary}`)) {
    return { kind: 'same-story', storyId: same.id, story };
  }
  return { kind: 'new-story', story };
}
