/** Made-up prices and decks for the tests of the Eye test, here and in the API. */

import type { Bar } from '@defigents/strategies';
import { BASE, DAY } from './bars.ts';
import { parseDeck, type DeckDefinition } from './deck.ts';
import { packBars, parseBars, type DeckQuestion } from './question.ts';
import { seededRandom } from './random.ts';

export const START = Date.UTC(2022, 0, 1);

/** Five minute candles from their closes: each opens where the one before closed. */
export function barsFrom(closes: readonly number[], first = 100, wick = 0): Bar[] {
  return closes.map((close, i) => {
    const open = closes[i - 1] ?? first;
    return {
      time: START + i * BASE,
      open,
      high: Math.max(open, close) + wick,
      low: Math.min(open, close) - wick,
      close,
      volume: 1,
    };
  });
}

/** A price that wanders by chance. */
export function randomWalk(days: number, seed = 1): Bar[] {
  const random = seededRandom(seed);
  let price = 2000;
  const closes = Array.from({ length: (days * DAY) / BASE }, () => (price *= 1 + (random() - 0.5) * 0.004));
  return barsFrom(closes, 2000, 0.5);
}

export const deckWith = (changes: Partial<DeckDefinition> = {}): DeckDefinition =>
  parseDeck({
    id: 'mini',
    title: 'Mini',
    question: 'Is there a trade?',
    practice: false,
    seed: 3,
    questions: 4,
    moments: [{ share: 1, rule: { kind: 'any', timeframe: '5m' } }],
    waitHours: 2,
    fillHours: 2,
    holdHours: 4,
    robot: 'against-move',
    reasons: ['RSI'],
    ...changes,
  });

/** A question as the app reads it back, starting at a time that is not the start of any longer candle. */
export function questionAt(base: readonly Bar[], number: number, at: number): DeckQuestion {
  const bars = parseBars(JSON.parse(JSON.stringify(packBars(base, at))), at);
  return { number, coin: 'SECRET', at, rule: 'any', marketCost: 0.0005, bars };
}
