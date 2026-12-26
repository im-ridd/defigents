import type { FlattenView, LiquidationGuardBody, TradeOrderView, VenuePositionView } from '@defigents/api-contract';
import { bpsOf } from './exit-draft.ts';
import { liquidationDistance } from './trade.ts';
import { formatTime } from './format.ts';

/**
 * Emergencies on Hyperliquid (Agents 3-7b), the parts the page computes: how a flatten reads, the
 * liquidation guard's thresholds as percents, and which orders came from them. The API checks the
 * thresholds again.
 */

/** Basis points as a percent: 1000 → "10%", 250 → "2.5%". */
export function percentOf(bps: number): string {
  return `${String(bps / 100)}%`;
}

/** `whole`: the venue only closes all of a position, whatever share the guard has. */
export function guardSummary(guard: LiquidationGuardBody, whole = false): string {
  if (!guard.enabled) return 'Off: no alert and no automatic reduction near liquidation.';
  const share = whole ? 'the whole position' : `${String(guard.reducePercent)}% of the position`;
  return (
    `Alert at ${percentOf(guard.alertBps)} from the liquidation price, ` +
    `then close ${share} at ${percentOf(guard.reduceBps)}, at most every 2 minutes. ` +
    'With high leverage it waits for half of the starting distance to be gone, then three quarters.'
  );
}

/** The guard's form: percents as typed. */
export interface GuardDraft {
  readonly enabled: boolean;
  readonly alert: string;
  readonly reduce: string;
  readonly share: string;
}

export function guardDraft(guard: LiquidationGuardBody): GuardDraft {
  return {
    enabled: guard.enabled,
    alert: String(guard.alertBps / 100),
    reduce: String(guard.reduceBps / 100),
    share: String(guard.reducePercent),
  };
}

/** The thresholds the API takes, or what is wrong with the typed ones. */
export function guardOf(draft: GuardDraft): { guard: LiquidationGuardBody } | { problem: string } {
  const alertBps = bpsOf(draft.alert);
  const reduceBps = bpsOf(draft.reduce);
  const share = draft.share.trim();
  const reducePercent = /^\d{1,3}$/u.test(share) ? Number(share) : null;
  if (alertBps === null || alertBps < 200 || alertBps > 5000) return { problem: 'Alert between 2% and 50%' };
  if (reduceBps === null || reduceBps < 100) return { problem: 'Reduce at 1% or more' };
  if (reduceBps >= alertBps) return { problem: 'Reduce closer to liquidation than the alert' };
  if (reducePercent === null || reducePercent < 10 || reducePercent > 100) {
    return { problem: 'Close between 10% and 100% each time' };
  }
  return { guard: { enabled: draft.enabled, alertBps, reduceBps, reducePercent } };
}

/** The guard of the API when it is not loaded yet: what the engine uses without a saved one. */
export const DEFAULT_GUARD: LiquidationGuardBody = { enabled: true, alertBps: 1000, reduceBps: 500, reducePercent: 25 };

/**
 * Distance (in percent) under which a position shows as near liquidation: the guard's alert, but at
 * most half of the distance at the entry, as the engine counts it (`guardFor`).
 */
export function alertPercent(guard: LiquidationGuardBody | undefined, position: VenuePositionView): number {
  const chosen = (guard ?? DEFAULT_GUARD).alertBps / 100;
  const start = liquidationDistance(position, position.entryPrice);
  return start === null || start <= 0 ? chosen : Math.min(chosen, start / 2);
}

/** How a flatten reads on the page: under way, done, or what is left to do. */
export function flattenNotice(flatten: FlattenView): { tone: 'warning' | 'info' | 'error'; text: string } {
  const positions = flatten.positions === 1 ? '1 position' : `${String(flatten.positions)} positions`;
  switch (flatten.status) {
    case 'open':
      return { tone: 'warning', text: 'Flattening: cancelling every order and closing every position at the market…' };
    case 'done': {
      const at = flatten.finishedAt === null ? '' : ` at ${formatTime(flatten.finishedAt)}`;
      const what = flatten.positions === 0 ? 'nothing was open' : `${positions} closed`;
      return { tone: 'info', text: `Flat${at}: orders cancelled, ${what}.` };
    }
    case 'failed':
      return {
        tone: 'error',
        text: `Flatten did not finish: ${flatten.reason ?? 'positions are still open'}. Check what is left and close it.`,
      };
  }
}

/** A word on orders the user did not place by hand. */
export function originLabel(order: TradeOrderView): string | null {
  if (order.origin === 'flatten') return 'Flatten';
  if (order.origin === 'guard') return 'Liquidation guard';
  if (order.origin === 'bot') return 'Bot';
  return null;
}
