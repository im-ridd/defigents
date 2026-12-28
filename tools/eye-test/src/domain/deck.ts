import { DAY, HOUR, TIMEFRAMES, type Candle, type Timeframe } from './candles.ts';
import { EyeTestError } from './errors.ts';
import { findMoments, type MomentRule } from './moments.ts';
import { pick, seededRandom } from './random.ts';

/** A test: which moments are asked, and how the trades are followed. Frozen once the first answer is given. */
export interface DeckDefinition {
  readonly id: string;
  readonly title: string;
  readonly question: string;
  /** A practice deck gives no verdict. */
  readonly practice: boolean;
  readonly seed: number;
  readonly questions: number;
  readonly moments: readonly { readonly share: number; readonly rule: MomentRule }[];
  /** How long one can keep watching before deciding. */
  readonly waitHours: number;
  readonly fillHours: number;
  readonly holdHours: number;
  /** The simple rule the eye is compared with: against or with the last four hours. */
  readonly robot: 'against-move' | 'with-move';
  /** The reasons offered as buttons. */
  readonly reasons: readonly string[];
}

export interface DeckQuestion {
  readonly series: string;
  readonly at: number;
  readonly rule: MomentRule['kind'];
}

/** The history a question needs before it. */
const WARM_UP = 100 * DAY;

/** The time a question may use after it starts. */
export function span(deck: Pick<DeckDefinition, 'waitHours' | 'fillHours' | 'holdHours'>): number {
  return (deck.waitHours + deck.fillHours + deck.holdHours) * HOUR;
}

const isCount = (x: unknown): x is number => typeof x === 'number' && Number.isInteger(x) && x > 0;
const isObject = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null;
const KINDS: readonly string[] = ['any', 'stretched-rsi', 'sharp-move', 'breakout'] satisfies MomentRule['kind'][];
const RULE_NUMBERS: Record<string, string> = { 'stretched-rsi': 'below', 'sharp-move': 'times', breakout: 'candles' };

function isMoment(x: unknown): boolean {
  if (!isObject(x) || typeof x.share !== 'number' || x.share <= 0 || !isObject(x.rule)) return false;
  const { kind, timeframe } = x.rule;
  if (typeof kind !== 'string' || !KINDS.includes(kind)) return false;
  if (typeof timeframe !== 'string' || !(timeframe in TIMEFRAMES)) return false;
  const number = RULE_NUMBERS[kind];
  return number === undefined || (typeof x.rule[number] === 'number' && x.rule[number] > 0);
}

/** Checks a deck file by hand: this tool has no dependencies. */
export function parseDeck(value: unknown): DeckDefinition {
  const x = isObject(value) ? value : {};
  const valid =
    typeof x.id === 'string' &&
    /^[a-z0-9-]+$/.test(x.id) &&
    [x.title, x.question].every((text) => typeof text === 'string' && text !== '') &&
    typeof x.practice === 'boolean' &&
    [x.seed, x.questions, x.waitHours, x.fillHours, x.holdHours].every(isCount) &&
    (x.robot === 'against-move' || x.robot === 'with-move') &&
    Array.isArray(x.moments) &&
    x.moments.length > 0 &&
    x.moments.every(isMoment) &&
    Array.isArray(x.reasons) &&
    x.reasons.every((reason) => typeof reason === 'string');
  if (!valid) throw new EyeTestError('invalid-deck', `The deck ${typeof x.id === 'string' ? x.id : ''} is not valid.`);
  return value as DeckDefinition;
}

/** For one series, the usable moments of each rule of the deck. */
export function candidates(
  deck: DeckDefinition,
  candlesOf: (timeframe: Timeframe) => readonly Candle[],
  { from, to }: { readonly from: number; readonly to: number },
): number[][] {
  const base = candlesOf('5m');
  const first = Math.max(from, (base[0]?.t ?? Infinity) + WARM_UP);
  const last = Math.min(to, base.at(-1)?.t ?? 0) - span(deck);
  return deck.moments.map(({ rule }) => findMoments(candlesOf, rule).filter((t) => t >= first && t <= last));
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
): DeckQuestion[] {
  const random = seededRandom(deck.seed);
  const names = [...bySeries.keys()];
  const distance = span(deck);
  const drawn: DeckQuestion[] = [];
  for (let attempt = 0; attempt < TRIES && drawn.length < deck.questions; attempt++) {
    const index = ruleOf(deck, random);
    const series = pick(names, random);
    const at = series === undefined ? undefined : pick(bySeries.get(series)?.[index] ?? [], random);
    const rule = deck.moments[index]?.rule.kind;
    if (series === undefined || at === undefined || rule === undefined) continue;
    if (drawn.every((x) => Math.abs(x.at - at) >= distance)) drawn.push({ series, at, rule });
  }
  if (drawn.length < deck.questions) {
    throw new EyeTestError(
      'deck-too-large',
      `Only ${drawn.length} questions of ${deck.questions} fit without overlapping.`,
    );
  }
  return drawn;
}
