import type {
  CurveWindow,
  DiscoverTrader,
  PositionedTraderView,
  PositioningSideView,
  StoryKind,
  StorySummaryView,
  StoryView,
  TraderDirection,
  TraderMove,
  TraderResponse,
  TraderStyle,
} from '@defigents/api-contract';
import type { ChartPoint } from '@/components/value-chart.tsx';
import { explorerTxUrl } from './explorers.ts';
import { formatAmount } from './format.ts';
import { percentFormat, signedPercent } from './pnl.ts';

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
  return `${percentFormat(1).format(Number(value) * 100)}%`;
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
export function traderName(trader: Pick<DiscoverTrader, 'displayName' | 'smartMoney' | 'vault'>): string | null {
  return trader.vault?.name ?? trader.displayName ?? trader.smartMoney?.label ?? null;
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

/** Text colour of a move or story by its tone. */
export const TONE_CLASSES = {
  up: 'text-emerald-300',
  down: 'text-red-300',
  neutral: 'text-zinc-200',
} as const;

/** Where a move or a story can be seen: the chain's explorer, or Hyperliquid's. */
export function txLink(source: string, hash: string | null): string | undefined {
  if (hash === null) return undefined;
  if (source.startsWith('eip155:')) return explorerTxUrl(source, hash, '');
  return `https://app.hyperliquid.xyz/explorer/tx/${hash}`;
}

const STORY_VERBS: Readonly<Partial<Record<StoryKind, string>>> = {
  opened: 'Opened',
  added: 'Added to',
  reduced: 'Reduced',
  closed: 'Closed',
  flipped: 'Flipped to',
  'round-trip': 'In and out of',
};

type StoryWords = Pick<StoryView, 'kind' | 'perp' | 'legs'>;
type Leg = StoryView['legs'][number];

function symbols(legs: readonly Leg[]): string {
  return [...new Set(legs.map((l) => l.symbol ?? '?'))].join(' + ');
}

function entering(legs: readonly Leg[]): Leg[] {
  return legs.filter((l) => !l.quantity.startsWith('-'));
}

function leaving(legs: readonly Leg[]): Leg[] {
  return legs.filter((l) => l.quantity.startsWith('-'));
}

/** What a story did ("Opened short") and on what ("ETH", "USDC → AERO"). */
export function storyTitle(story: StoryWords): { action: string; subject: string } {
  if (story.perp) {
    return { action: `${STORY_VERBS[story.kind] ?? 'Traded'} ${story.perp.side}`, subject: story.perp.symbol ?? '?' };
  }
  const out = symbols(leaving(story.legs));
  const into = symbols(entering(story.legs));
  if (story.kind === 'sent') return { action: 'Sent', subject: out || '?' };
  if (story.kind === 'received') return { action: 'Received', subject: into || '?' };
  if (out && into) return { action: 'Swapped', subject: `${out} → ${into}` };
  return into ? { action: 'Bought', subject: into } : { action: 'Sold', subject: out || '?' };
}

/**
 * Which way the trader's bet moved: up when the exposure grew long (or a short shrank), down the
 * other way. EVM: what enters is up, what leaves down, a swap neither.
 */
export function storyTone(story: StoryWords): 'up' | 'down' | 'neutral' {
  if (story.perp) {
    const change = Number(story.perp.positionAfter) - Number(story.perp.positionBefore);
    if (change === 0) return 'neutral';
    return change > 0 ? 'up' : 'down';
  }
  if (story.kind === 'sent') return 'down';
  return story.kind === 'received' ? 'up' : 'neutral';
}

/** The logo of a story: the market, or the token that entered the wallet. */
export function storyLogo(story: StoryWords): { url: string | null; symbol: string | null } {
  if (story.perp) return { url: story.perp.logoUrl, symbol: story.perp.symbol };
  const leg = entering(story.legs)[0] ?? story.legs[0];
  return { url: leg?.logoUrl ?? null, symbol: leg?.symbol ?? null };
}

const timesFormat = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 });

/**
 * How much of the trader's money a story moved: "23.3% of account", "<0.1% of account"; with
 * leverage it can pass the account: "3.4× account".
 */
export function shareText(share: string | null): string {
  if (share === null) return '';
  const value = Number(share);
  if (value >= 1) return `${timesFormat.format(value)}× account`;
  return value < 0.001 ? '<0.1% of account' : `${plainPercent(share)} of account`;
}

/** The facts of a story that are not money: leverage, orders, how much the position changed. */
export function storyFacts(story: Pick<StoryView, 'perp'>): string[] {
  const perp = story.perp;
  if (!perp) return [];
  const facts: string[] = [];
  if (perp.leverage !== null) facts.push(`${formatAmount(perp.leverage)}×`);
  if (perp.orders > 1) facts.push(`${String(perp.orders)} orders`);
  if (perp.change !== null) facts.push(`position ${fractionPercent(perp.change, 0)}`);
  return facts;
}

/**
 * The result of a perp story: the PnL (net of fees) when it closed something, else only the fees
 * paid, which are no PnL. Null when there is neither.
 */
export function storyResult(
  perp: Pick<NonNullable<StoryView['perp']>, 'realizedPnl' | 'fees'>,
): { label: 'PnL' | 'fees'; usd: string } | null {
  const closed = Number(perp.realizedPnl) + Number(perp.fees);
  if (Math.abs(closed) >= 1e-9) return { label: 'PnL', usd: perp.realizedPnl };
  return Number(perp.fees) > 0 ? { label: 'fees', usd: perp.fees } : null;
}

/** A coin of the summary: which way the money went and how many traders on each side. */
export function flowWords(flow: Pick<StorySummaryView['flows'][number], 'netUsd' | 'buyers' | 'sellers'>): {
  direction: string;
  traders: string;
} {
  const sides = [
    flow.buyers > 0 ? `${String(flow.buyers)} buying` : '',
    flow.sellers > 0 ? `${String(flow.sellers)} selling` : '',
  ];
  return {
    direction: flow.netUsd.startsWith('-') ? 'Net selling' : 'Net buying',
    traders: sides.filter(Boolean).join(' · '),
  };
}

/** Which way a group leans on a coin, from its net exposure: "Net long", "Net short", "Flat". */
export function leanText(side: Pick<PositioningSideView, 'netUsd'>): string {
  const net = Number(side.netUsd);
  if (net === 0) return 'Flat';
  return net > 0 ? 'Net long' : 'Net short';
}

/** Share of the money held long, 0 to 100, for the long/short bar. */
export function longPercent(side: Pick<PositioningSideView, 'longUsd' | 'shortUsd'>): number {
  const long = Number(side.longUsd);
  const total = long + Number(side.shortUsd);
  return total > 0 ? (long / total) * 100 : 50;
}

/** "23 long · 7 short". */
export function sidesText(side: Pick<PositioningSideView, 'longs' | 'shorts'>): string {
  return `${String(side.longs)} long · ${String(side.shorts)} short`;
}

/** Perp coins on Hyperliquid have plain names: a symbol like "BTC" can have one, "USDC.e" cannot. */
export function perpCoinName(symbol: string | null): string | undefined {
  return symbol !== null && /^[A-Za-z0-9]{1,20}$/.test(symbol) ? symbol : undefined;
}

/** The sides of the traders listed on a coin, as the bar and the counts show them (display only). */
export function tradersSides(
  traders: readonly Pick<PositionedTraderView, 'side' | 'valueUsd'>[],
): Pick<PositioningSideView, 'longs' | 'shorts' | 'longUsd' | 'shortUsd'> {
  const longs = traders.filter((t) => t.side === 'long');
  const shorts = traders.filter((t) => t.side === 'short');
  const total = (list: typeof traders): string => String(list.reduce((sum, t) => sum + Number(t.valueUsd), 0));
  return { longs: longs.length, shorts: shorts.length, longUsd: total(longs), shortUsd: total(shorts) };
}
