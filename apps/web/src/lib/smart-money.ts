import type {
  CurveWindow,
  DiscoverTrader,
  TraderDirection,
  TraderMove,
  TraderResponse,
  TraderStyle,
} from '@defigents/api-contract';
import type { ChartPoint } from '@/components/value-chart.tsx';
import { signedPercent } from './pnl.ts';

/** Words and small calculations of the Smart Money section (ADR 0032). Display only. */

export const STYLE_LABELS: Readonly<Record<TraderStyle, string>> = {
  holder: 'Holds for days',
  swing: 'Swing trader',
  'day-trader': 'Day trader',
  scalper: 'Scalper',
  'market-maker': 'Market maker',
  bot: 'Bot',
  inactive: 'Inactive',
};

export const DIRECTION_LABELS: Readonly<Record<TraderDirection, string>> = {
  long: 'Mostly long',
  short: 'Mostly short',
  neutral: 'Long and short',
  flat: 'No open positions',
};

/** A fraction as a signed percentage ("0.125" → "+12.5%"), empty without one. */
export function fractionPercent(value: string | null | undefined, places = 1): string {
  if (value === null || value === undefined) return '';
  return signedPercent(Number(value) * 100, places);
}

/** A fraction as a plain percentage ("0.1" → "10%"), "—" without one. */
export function plainPercent(value: string | null | undefined): string {
  if (value === null || value === undefined) return '—';
  return `${new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 }).format(Number(value) * 100)}%`;
}

const PERP_VERBS: Readonly<Record<string, string>> = {
  open: 'Opened',
  increase: 'Added to',
  reduce: 'Reduced',
  close: 'Closed',
  flip: 'Flipped to',
};

/** What a move did, in a few words: "Opened long", "Sold", "Received". */
export function moveTitle(move: Pick<TraderMove, 'kind' | 'side' | 'quantity'>): string {
  const perp = PERP_VERBS[move.kind];
  if (perp !== undefined) return move.side ? `${perp} ${move.side}` : perp;
  if (move.kind === 'swap') return move.quantity.startsWith('-') ? 'Sold' : 'Bought';
  return move.kind === 'send' ? 'Sent' : 'Received';
}

/** Green for what grows a position or enters the wallet, red for what leaves or shrinks. */
export function moveTone(move: Pick<TraderMove, 'kind' | 'quantity'>): 'up' | 'down' | 'neutral' {
  if (move.kind === 'open' || move.kind === 'increase' || move.kind === 'flip') return 'up';
  if (move.kind === 'reduce' || move.kind === 'close') return 'down';
  return move.quantity.startsWith('-') ? 'down' : 'up';
}

/** A curve of the account: its value or its PnL over time, for the value chart. */
export function curvePoints(
  perp: NonNullable<TraderResponse['perp']>,
  window: CurveWindow,
  field: 'value' | 'pnl',
): ChartPoint[] {
  return perp.curves[window].map(([ms, value, pnl]) => ({
    ts: new Date(ms).toISOString(),
    value: field === 'value' ? value : pnl,
  }));
}

/** The change of the PnL over a curve: last minus first ("—" without two points). */
export function curveChange(points: readonly ChartPoint[]): number | null {
  const first = points[0];
  const last = points.at(-1);
  if (!first || !last || points.length < 2) return null;
  return Number(last.value) - Number(first.value);
}

/** No money on Hyperliquid and no positions: the address does not trade there. */
export function noPerpAccount(perp: TraderResponse['perp']): boolean {
  return perp !== null && Number(perp.accountValue) === 0 && perp.positions.length === 0;
}

/** The name shown for a trader: the workspace's label, the venue's name, the provider's label, or none. */
export function traderName(trader: Pick<DiscoverTrader, 'displayName' | 'smartMoney'>): string | null {
  return trader.displayName ?? trader.smartMoney?.label ?? null;
}

/** Page of a trader, followed or not. */
export function traderHref(address: string): string {
  return `/smart-money/trader?address=${address}`;
}

/** Fills of one order in a row: same wallet, asset and kind, each within this gap of the next. */
const GROUP_GAP_MS = 15 * 60_000;

/** One row of the feed: a move, or the fills of one order added up (display only). */
export interface MoveGroup {
  /** The newest move of the group: its title, link and time. */
  readonly move: TraderMove;
  readonly count: number;
  /** When the oldest fill happened. */
  readonly since: string;
  readonly quantity: string;
  readonly valueUsd: string | null;
  readonly realizedPnl: string | null;
  readonly approximate: boolean;
}

function sameOrder(group: MoveGroup, last: TraderMove, next: TraderMove): boolean {
  return (
    next.followedId === group.move.followedId &&
    next.source === group.move.source &&
    next.asset === group.move.asset &&
    next.kind === group.move.kind &&
    next.side === group.move.side &&
    Date.parse(last.ts) - Date.parse(next.ts) <= GROUP_GAP_MS
  );
}

function addUp(a: string | null, b: string | null): string | null {
  if (a === null) return b;
  if (b === null) return a;
  return String(Number(a) + Number(b));
}

function single(move: TraderMove): MoveGroup {
  const { quantity, valueUsd, realizedPnl, approximate } = move;
  return { move, count: 1, since: move.ts, quantity, valueUsd, realizedPnl, approximate };
}

/**
 * Folds the fills of one order into a row: a whale's order slicing into forty fills would
 * otherwise fill the feed with forty "Reduced short" rows. Moves arrive newest first.
 */
export function groupMoves(moves: readonly TraderMove[]): MoveGroup[] {
  const groups: MoveGroup[] = [];
  let last: TraderMove | undefined;
  for (const move of moves) {
    const current = groups.at(-1);
    if (current && last && sameOrder(current, last, move)) {
      groups[groups.length - 1] = {
        ...current,
        count: current.count + 1,
        since: move.ts,
        quantity: String(Number(current.quantity) + Number(move.quantity)),
        valueUsd: addUp(current.valueUsd, move.valueUsd),
        realizedPnl: addUp(current.realizedPnl, move.realizedPnl),
        approximate: current.approximate || move.approximate,
      };
    } else {
      groups.push(single(move));
    }
    last = move;
  }
  return groups;
}
