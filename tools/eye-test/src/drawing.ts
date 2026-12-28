import {
  aggregate,
  DAY,
  InvalidDeckError,
  seededRandom,
  span,
  type Bar,
  type DeckDefinition,
  type MomentRule,
  type Timeframe,
} from '../../../packages/eye-test/src/index.ts';
import { findMoments } from './moments.ts';

/** A question before its candles are packed: which series, and when. */
export interface DrawnQuestion {
  readonly series: string;
  readonly at: number;
  readonly rule: MomentRule['kind'];
}

/** The history a question needs before it. */
const WARM_UP = 100 * DAY;

/** The candles of every length built from the same ones, each built once. */
export function allTimeframes(base: readonly Bar[]): (timeframe: Timeframe) => readonly Bar[] {
  const built = new Map<Timeframe, readonly Bar[]>([['5m', base]]);
  return (timeframe) => {
    const candles = built.get(timeframe) ?? aggregate(base, timeframe);
    built.set(timeframe, candles);
    return candles;
  };
}

/** For one series, the usable moments of each rule of the deck. */
export function candidates(
  deck: DeckDefinition,
  candlesOf: (timeframe: Timeframe) => readonly Bar[],
  { from, to }: { readonly from: number; readonly to: number },
): number[][] {
  const base = candlesOf('5m');
  const first = Math.max(from, (base[0]?.time ?? Infinity) + WARM_UP);
  const last = Math.min(to, base.at(-1)?.time ?? 0) - span(deck);
  return deck.moments.map(({ rule }) => findMoments(candlesOf, rule).filter((t) => t >= first && t <= last));
}

function pick<T>(items: readonly T[], random: () => number): T | undefined {
  return items[Math.floor(random() * items.length)];
}

/** Which rule each question uses, in proportion to the shares. */
function ruleOf(deck: DeckDefinition, random: () => number): number {
  const total = deck.moments.reduce((sum, x) => sum + x.share, 0);
  let left = random() * total;
  for (const [index, { share }] of deck.moments.entries()) {
    left -= share;
    if (left < 0) return index;
  }
  return 0;
}

const TRIES = 200_000;

/**
 * Draws the questions. No two overlap in time, on any coin: the end of one cannot tell the answer of another, and
 * every answer counts as a separate one.
 */
export function drawQuestions(
  deck: DeckDefinition,
  bySeries: ReadonlyMap<string, readonly (readonly number[])[]>,
): DrawnQuestion[] {
  const random = seededRandom(deck.seed);
  const names = [...bySeries.keys()];
  const distance = span(deck);
  const drawn: DrawnQuestion[] = [];
  for (let attempt = 0; attempt < TRIES && drawn.length < deck.questions; attempt++) {
    const index = ruleOf(deck, random);
    const series = pick(names, random);
    const at = series === undefined ? undefined : pick(bySeries.get(series)?.[index] ?? [], random);
    const rule = deck.moments[index]?.rule.kind;
    if (series === undefined || at === undefined || rule === undefined) continue;
    if (drawn.every((x) => Math.abs(x.at - at) >= distance)) drawn.push({ series, at, rule });
  }
  if (drawn.length < deck.questions) {
    throw new InvalidDeckError(`Only ${drawn.length} questions of ${deck.questions} fit without overlapping.`);
  }
  return drawn;
}
