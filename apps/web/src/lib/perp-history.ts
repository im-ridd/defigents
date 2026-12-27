import type { ClosedPositionCause, ClosedPositionView } from '@defigents/api-contract';
import type { PerpPlace } from './open-perps.ts';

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

/** The positions a wallet closed on an exchange, as last read. */
export interface ClosesRead extends PerpPlace {
  /** The latest first; undefined until they are read. */
  readonly positions: readonly ClosedPositionView[] | undefined;
  /** The last reading failed. */
  readonly failed: boolean;
}

export interface ClosedRow extends PerpPlace {
  readonly key: string;
  readonly position: ClosedPositionView;
}

export interface RecentCloses {
  readonly rows: readonly ClosedRow[];
  /** Some exchanges have not answered yet. */
  readonly loading: boolean;
  /** The exchanges that could not be read, by name. */
  readonly missing: readonly string[];
}

/** How many still count as recent: the older ones are in the wallet's own history. */
const RECENT = 20;

/** What every wallet closed on every exchange, together, the latest first. */
export function recentCloses(reads: readonly ClosesRead[]): RecentCloses {
  const rows = reads
    .flatMap(({ wallet, venue, positions = [] }) =>
      positions.map((position): ClosedRow => ({
        key: `${wallet.id}|${venue.slug}|${position.market}|${position.closedAt}`,
        wallet,
        venue,
        position,
      })),
    )
    .toSorted((a, b) => Date.parse(b.position.closedAt) - Date.parse(a.position.closedAt))
    .slice(0, RECENT);
  const unread = reads.filter((r) => r.positions === undefined);
  return {
    rows,
    loading: unread.some((r) => !r.failed),
    missing: [...new Set(unread.filter((r) => r.failed).map((r) => r.venue.name))],
  };
}
