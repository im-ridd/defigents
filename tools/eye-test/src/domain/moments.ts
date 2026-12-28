import { DAY, TIMEFRAMES, type Candle, type Timeframe } from './candles.ts';
import { rsi } from './indicators.ts';

/**
 * How a deck finds the moments to ask about. To test another kind of setup add a variant here, its case in `matches`
 * and its name in deck.ts: the compiler points at what is missing.
 */
export type MomentRule =
  | { readonly kind: 'any'; readonly timeframe: Timeframe }
  | { readonly kind: 'stretched-rsi'; readonly timeframe: Timeframe; readonly below: number }
  | { readonly kind: 'sharp-move'; readonly timeframe: Timeframe; readonly times: number }
  | { readonly kind: 'breakout'; readonly timeframe: Timeframe; readonly candles: number };

const SHARP_CANDLES = 4;
const TYPICAL_DAYS = 30;

/** The move of the last four candles, in multiples of its usual size over the thirty days before. */
function moveInTypicalSizes(candles: readonly Candle[], timeframe: Timeframe): number[] {
  const month = (TYPICAL_DAYS * DAY) / TIMEFRAMES[timeframe];
  const moves = candles.map((x, i) => x.c / (candles[i - SHARP_CANDLES]?.c ?? x.c) - 1);
  let squares = 0;
  return moves.map((move, i) => {
    const entering = moves[i - SHARP_CANDLES] ?? 0;
    const leaving = moves[i - SHARP_CANDLES - month] ?? 0;
    squares += entering ** 2 - leaving ** 2;
    return i < month + SHARP_CANDLES || squares <= 0 ? 0 : move / Math.sqrt(squares / month);
  });
}

function breaks(candles: readonly Candle[], length: number): boolean[] {
  const outside = (i: number, isInside: (y: Candle) => boolean): boolean => {
    for (let j = i - 1; j >= i - length; j--) {
      const before = candles[j];
      if (!before || isInside(before)) return false;
    }
    return true;
  };
  return candles.map(({ c }, i) => outside(i, (y) => y.h >= c) || outside(i, (y) => y.l <= c));
}

function matches(candles: readonly Candle[], rule: MomentRule): boolean[] {
  switch (rule.kind) {
    case 'any':
      return candles.map(() => true);
    case 'stretched-rsi':
      return rsi(candles.map((x) => x.c)).map((x) => x !== null && (x < rule.below || x > 100 - rule.below));
    case 'sharp-move':
      return moveInTypicalSizes(candles, rule.timeframe).map((x) => Math.abs(x) > rule.times);
    case 'breakout':
      return breaks(candles, rule.candles);
  }
}

/** The instants, at the close of a candle, when a rule starts to hold. Only what was known by then is used. */
export function findMoments(candlesOf: (timeframe: Timeframe) => readonly Candle[], rule: MomentRule): number[] {
  const candles = candlesOf(rule.timeframe);
  const holds = matches(candles, rule);
  const starts = candles.filter((_, i) => holds[i] === true && (rule.kind === 'any' || holds[i - 1] !== true));
  return starts.map((x) => x.t + TIMEFRAMES[rule.timeframe]);
}
