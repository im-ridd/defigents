import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BASE, DAY, type Candle } from '../src/domain/candles.ts';
import { seededRandom } from '../src/domain/random.ts';

export const START = Date.UTC(2022, 0, 1);

/** Five minute candles from their closes: each opens where the one before closed. */
export function candlesFrom(closes: readonly number[], first = 100, wick = 0): Candle[] {
  return closes.map((c, i) => {
    const o = closes[i - 1] ?? first;
    return { t: START + i * BASE, o, h: Math.max(o, c) + wick, l: Math.min(o, c) - wick, c, v: 1 };
  });
}

/** A price that wanders by chance. */
export function randomWalk(days: number, seed = 1): Candle[] {
  const random = seededRandom(seed);
  let price = 2000;
  const closes = Array.from({ length: (days * DAY) / BASE }, () => (price *= 1 + (random() - 0.5) * 0.004));
  return candlesFrom(closes, 2000, 0.5);
}

export const temporaryFolder = (): string => mkdtempSync(join(tmpdir(), 'eye-test-'));
