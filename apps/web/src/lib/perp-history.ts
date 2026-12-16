import type { ClosedPositionCause, ClosedPositionView } from '@defigents/api-contract';

/** How a closed position ended, in words (3-10e). */
export const CAUSE_LABELS: Readonly<Record<ClosedPositionCause, string>> = {
  'take-profit': 'Take profit',
  stop: 'Stop loss',
  trailing: 'Trailing stop',
  breakeven: 'Break-even stop',
  'time-exit': 'Closing time',
  limit: 'Limit order',
  market: 'Closed at the market',
  flatten: 'Flatten',
  guard: 'Liquidation guard',
  liquidation: 'Liquidated',
  adl: 'Auto-deleveraged',
  other: 'Outside DeFiGents',
};

/**
 * The net result over the margin the position used, in percent, as Hyperliquid shows a ROE: null
 * when its leverage is unknown (opened outside DeFiGents). For display only.
 */
export function closedRoe(
  position: Pick<ClosedPositionView, 'net' | 'size' | 'entryPrice' | 'leverage'>,
): number | null {
  if (position.leverage === null || position.leverage <= 0) return null;
  const margin = (Number(position.size) * Number(position.entryPrice)) / position.leverage;
  return margin > 0 ? (Number(position.net) / margin) * 100 : null;
}

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

/** "3h 5m", or "3h" when the smaller unit is zero. */
function twoUnits(big: number, bigUnit: string, small: number, smallUnit: string): string {
  const first = String(big) + bigUnit;
  return small > 0 ? `${first} ${String(small)}${smallUnit}` : first;
}

/** How long it was held: "45s", "12m", "3h 5m", "2d 4h". */
export function heldFor(openedAt: string, closedAt: string): string {
  const ms = Math.max(0, Date.parse(closedAt) - Date.parse(openedAt));
  if (ms < MINUTE_MS) return `${String(Math.round(ms / 1000))}s`;
  if (ms < HOUR_MS) return `${String(Math.floor(ms / MINUTE_MS))}m`;
  if (ms < DAY_MS) return twoUnits(Math.floor(ms / HOUR_MS), 'h', Math.floor((ms % HOUR_MS) / MINUTE_MS), 'm');
  return twoUnits(Math.floor(ms / DAY_MS), 'd', Math.floor((ms % DAY_MS) / HOUR_MS), 'h');
}
