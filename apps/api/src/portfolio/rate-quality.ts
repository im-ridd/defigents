import {
  addDecimals,
  compareDecimals,
  decimal,
  multiplyDecimals,
  roundDecimal,
  type DecimalString,
} from '@defigents/core';

/**
 * How far a pool's rate can be believed (block 3e-3): the rate the suggestions count on, and the
 * cautions on it in plain English. Pure.
 */
export interface RateFacts {
  readonly apy: DecimalString;
  readonly apyBase: DecimalString | null;
  readonly apyReward: DecimalString | null;
  readonly apyMean30d: DecimalString | null;
  readonly apyDays: number | null;
  readonly rewardSymbols: readonly string[];
}

/** A rate this far above its 30-day average is a jump, not the pool's usual pay. */
const JUMP_FACTOR = decimal('1.5');
/** …and at least this many points above it (0.3% against 0.1% is noise). */
const JUMP_POINTS = decimal('1');
/** Fewer days of rates than this: too young to know its usual pay. */
const YOUNG_POOL_DAYS = 30;

const percent = (value: DecimalString): string => `${roundDecimal(value, value.startsWith('0.') ? 2 : 1)}%`;

/**
 * The rate to count on: the lower of today's and the 30-day average, so a short spike neither
 * ranks a pool first nor inflates what it would earn.
 */
export function steadyApy(rate: RateFacts): DecimalString {
  const mean = rate.apyMean30d;
  return mean !== null && compareDecimals(mean, rate.apy) < 0 ? mean : rate.apy;
}

function jumped(rate: RateFacts): boolean {
  const mean = rate.apyMean30d;
  if (mean === null) return false;
  return (
    compareDecimals(rate.apy, multiplyDecimals(mean, JUMP_FACTOR)) > 0 &&
    compareDecimals(rate.apy, addDecimals(mean, JUMP_POINTS)) >= 0
  );
}

/** Most of the rate comes as reward tokens: it lasts as long as the incentives and their price. */
export function mostlyRewards(rate: RateFacts): boolean {
  const reward = rate.apyReward;
  if (reward === null || compareDecimals(reward, decimal('0')) <= 0) return false;
  return rate.apyBase === null || compareDecimals(reward, rate.apyBase) > 0;
}

/** Cautions on the rate itself, shown whatever the protocol. */
export function rateNotes(rate: RateFacts): string[] {
  const notes: string[] = [];
  if (jumped(rate) && rate.apyMean30d !== null) {
    notes.push(`Rate jumped: ${percent(rate.apy)} now, ${percent(rate.apyMean30d)} on average over 30 days`);
  }
  if (rate.apyDays !== null && rate.apyDays < YOUNG_POOL_DAYS) {
    notes.push(rate.apyDays === 1 ? 'New pool: 1 day of rates' : `New pool: ${String(rate.apyDays)} days of rates`);
  }
  if (mostlyRewards(rate)) {
    const tokens = rate.rewardSymbols.length > 0 ? rate.rewardSymbols.join(', ') : 'reward tokens';
    notes.push(`Mostly paid in ${tokens}: the rate falls with their price or when the incentives end`);
  }
  return notes;
}
