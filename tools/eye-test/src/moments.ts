import {
  DAY,
  lineOf,
  TIMEFRAMES,
  type Bar,
  type MomentRule,
  type Timeframe,
} from '../../../packages/eye-test/src/index.ts';

/**
 * Finds the moments a deck asks about. To test another kind of setup add a variant to `MomentRule`
 * (packages/eye-test/src/deck.ts) and its case in `matches`: the compiler points at what is missing.
 */

const SHARP_CANDLES = 4;
const TYPICAL_DAYS = 30;

/** The move of the last four candles, in multiples of its usual size over the thirty days before. */
function moveInTypicalSizes(candles: readonly Bar[], timeframe: Timeframe): number[] {
  const month = (TYPICAL_DAYS * DAY) / TIMEFRAMES[timeframe];
  const moves = candles.map((x, i) => x.close / (candles[i - SHARP_CANDLES]?.close ?? x.close) - 1);
  let squares = 0;
  return moves.map((move, i) => {
    const entering = moves[i - SHARP_CANDLES] ?? 0;
    const leaving = moves[i - SHARP_CANDLES - month] ?? 0;
    squares += entering ** 2 - leaving ** 2;
    return i < month + SHARP_CANDLES || squares <= 0 ? 0 : move / Math.sqrt(squares / month);
  });
}

function breaks(candles: readonly Bar[], length: number): boolean[] {
  const outside = (i: number, isInside: (y: Bar) => boolean): boolean => {
    for (let j = i - 1; j >= i - length; j--) {
      const before = candles[j];
      if (!before || isInside(before)) return false;
    }
    return true;
  };
  return candles.map(({ close }, i) => outside(i, (y) => y.high >= close) || outside(i, (y) => y.low <= close));
}

function matches(candles: readonly Bar[], rule: MomentRule): boolean[] {
  switch (rule.kind) {
    case 'any':
      return candles.map(() => true);
    case 'stretched-rsi':
      return lineOf({ type: 'rsi' }, candles).map((x) => x !== null && (x < rule.below || x > 100 - rule.below));
    case 'sharp-move':
      return moveInTypicalSizes(candles, rule.timeframe).map((x) => Math.abs(x) > rule.times);
    case 'breakout':
      return breaks(candles, rule.candles);
  }
}

/** The instants, at the close of a candle, when a rule starts to hold. Only what was known by then is used. */
export function findMoments(candlesOf: (timeframe: Timeframe) => readonly Bar[], rule: MomentRule): number[] {
  const candles = candlesOf(rule.timeframe);
  const holds = matches(candles, rule);
  const starts = candles.filter((_, i) => holds[i] === true && (rule.kind === 'any' || holds[i - 1] !== true));
  return starts.map((x) => x.time + TIMEFRAMES[rule.timeframe]);
}
