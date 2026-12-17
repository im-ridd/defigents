import { compareDecimals, decimal, multiplyDecimals, negateDecimal, type DecimalString } from '@defigents/core';
import type { Protections } from '../definition/schema.ts';

/**
 * The strategy's own protections (ADR 0040): past a loss limit, during a pause after a losing
 * streak, or past the order rate, no new position. Closing is never held back. The risk engine
 * checks the bot's limits again before any order (Agents 4-7).
 */

const MINUTE = 60_000;

export interface ProtectionState {
  /** Losing positions in a row since the last winning one or the last pause. */
  readonly lossStreak: number;
  /** No new position before this time (ms), after a losing streak. */
  readonly pausedUntil: number | null;
  /** When the bot's last orders were asked (ms), for the order rate. */
  readonly orders: readonly number[];
}

export const NEW_PROTECTIONS: ProtectionState = { lossStreak: 0, pausedUntil: null, orders: [] };

export type ProtectionBlock = 'total-loss' | 'daily-loss' | 'losing-streak' | 'order-rate';

export interface Results {
  readonly resultToday: DecimalString;
  readonly resultTotal: DecimalString;
}

/** `−budget × bps / 10000`: the result at which a loss limit is reached. */
function lossLimit(budget: DecimalString, bps: number): DecimalString {
  return negateDecimal(multiplyDecimals(budget, multiplyDecimals(decimal(String(bps)), decimal('0.0001'))));
}

function recentOrders(state: ProtectionState, now: number): readonly number[] {
  return state.orders.filter((at) => now - at < MINUTE);
}

/** Why a new position may not open now; null when it may. */
export function protectionBlock(
  protections: Protections,
  state: ProtectionState,
  results: Results,
  budget: DecimalString,
  now: number,
): ProtectionBlock | null {
  if (compareDecimals(results.resultTotal, lossLimit(budget, protections.maxTotalLossBps)) <= 0) return 'total-loss';
  if (compareDecimals(results.resultToday, lossLimit(budget, protections.maxDailyLossBps)) <= 0) return 'daily-loss';
  if (state.pausedUntil !== null && now < state.pausedUntil) return 'losing-streak';
  if (recentOrders(state, now).length >= protections.maxOrdersPerMinute) return 'order-rate';
  return null;
}

/** Records orders asked at `now`, forgetting those older than a minute. */
export function withOrders(state: ProtectionState, now: number, count: number): ProtectionState {
  if (count === 0) return state;
  return { ...state, orders: [...recentOrders(state, now), ...Array.from({ length: count }, () => now)] };
}

/** After a position of the bot closed with `result`: the streak grows on a loss, a pause may start. */
export function afterClose(
  protections: Protections,
  state: ProtectionState,
  result: DecimalString,
  at: number,
  barMs: number,
): ProtectionState {
  if (compareDecimals(result, decimal('0')) >= 0) return { ...state, lossStreak: 0 };
  const lossStreak = state.lossStreak + 1;
  const streak = protections.losingStreak;
  if (streak === undefined || lossStreak < streak.losses) return { ...state, lossStreak };
  return { ...state, lossStreak: 0, pausedUntil: at + streak.pauseBars * barMs };
}
