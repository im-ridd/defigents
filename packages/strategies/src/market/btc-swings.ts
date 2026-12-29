import type { DailyClose } from '@defigents/core';

/**
 * Whether Bitcoin is calm or agitated (ADR 0062): how much it moves from day to day in the last 30
 * days, against what has been usual in its last three years. The rule is the one of research 17,
 * frozen: the trials of the Lab depend on it. It is a statistic, not an amount: plain numbers, like the
 * indicators.
 */

export const SWINGS_STATES = ['calm', 'agitated'] as const;
export type SwingsState = (typeof SWINGS_STATES)[number];

export const BTC_SWINGS = {
  /** Daily returns whose spread is the swings of a day. */
  windowDays: 30,
  /** Days whose median swings are the usual ones; at least `minDays` of them. */
  usualDays: 1095,
  minDays: 365,
} as const;

const DAY = 86_400_000;

/** The swings as they were known at the close of a day. */
export interface SwingsPoint {
  /** The end of the day whose close made it (ms): nothing earlier could have known it. */
  readonly at: number;
  readonly state: SwingsState;
  /** The swings over the usual ones: calm up to 1. */
  readonly ratio: number;
  /** When this state began (ms), as far back as the history tells. */
  readonly since: number;
}

/** The standard deviation (sample) of the values. */
function spread(values: readonly number[]): number {
  const mean = values.reduce((sum, v) => sum + v, 0) / values.length;
  return Math.sqrt(values.reduce((sum, v) => sum + (v - mean) ** 2, 0) / (values.length - 1));
}

/** The first position of an ordered list whose value is not below `value`. */
function positionOf(sorted: readonly number[], value: number): number {
  let low = 0;
  let high = sorted.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if ((sorted[middle] ?? 0) < value) low = middle + 1;
    else high = middle;
  }
  return low;
}

/** The median of the last `size` values, kept in order as they come and go. */
class RollingMedian {
  readonly #size: number;
  readonly #recent: number[] = [];
  readonly #sorted: number[] = [];

  constructor(size: number) {
    this.#size = size;
  }

  get count(): number {
    return this.#sorted.length;
  }

  push(value: number): void {
    this.#recent.push(value);
    this.#sorted.splice(positionOf(this.#sorted, value), 0, value);
    if (this.#recent.length <= this.#size) return;
    const oldest = this.#recent.shift();
    if (oldest !== undefined) this.#sorted.splice(positionOf(this.#sorted, oldest), 1);
  }

  median(): number {
    const half = Math.floor(this.#sorted.length / 2);
    const upper = this.#sorted[half] ?? 0;
    return this.#sorted.length % 2 === 1 ? upper : (upper + (this.#sorted[half - 1] ?? 0)) / 2;
  }
}

/** Bitcoin's swings over a history of its daily closes: what was known at any moment of it. */
export class BtcSwings {
  readonly #byDay = new Map<number, SwingsPoint>();

  /** Days oldest first, one per day. */
  constructor(days: readonly DailyClose[]) {
    const { windowDays, usualDays, minDays } = BTC_SWINGS;
    const returns: number[] = [];
    const usual = new RollingMedian(usualDays);
    let last: SwingsPoint | null = null;
    let before: number | null = null;
    for (const day of days) {
      const close = Math.log(Number(day.close));
      if (before !== null) returns.push(close - before);
      before = close;
      if (returns.length < windowDays) continue;
      const swings = spread(returns.slice(-windowDays));
      usual.push(swings);
      if (usual.count < minDays) continue;
      last = nextPoint(last, day.start.getTime() + DAY, swings, usual.median());
      this.#byDay.set(last.at / DAY, last);
    }
  }

  /**
   * What was known at `time` (ms): the reading of the last midnight, or the one before while the new
   * day's candle is on its way. Null when the history is too short, or stopped before that.
   */
  at(time: number): SwingsPoint | null {
    const today = Math.floor(time / DAY);
    return this.#byDay.get(today) ?? this.#byDay.get(today - 1) ?? null;
  }
}

function nextPoint(last: SwingsPoint | null, at: number, swings: number, usual: number): SwingsPoint {
  const state: SwingsState = swings <= usual ? 'calm' : 'agitated';
  return { at, state, ratio: swings / usual, since: last?.state === state ? last.since : at };
}
