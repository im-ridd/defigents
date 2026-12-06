import { addDecimals, compareDecimals, divideDecimals, multiplyDecimals, sumDecimals } from '../decimal-math.ts';
import { decimal, type DecimalString } from '../decimal.ts';
import type { AssetId } from '../ids/caip.ts';
import type { EvmMoveKind } from './evm-moves.ts';
import type { PerpSide } from './model.ts';
import type { PerpMoveKind } from './moves.ts';

/**
 * Stories (ADR 0033): the moves of a trader told as what they did to a position ("opened a short on
 * HYPE", "closed the BTC long") instead of one row per order. Pure functions over stored moves.
 */

/** A move as stored for a tracked address (one per perp order or EVM transfer). */
export interface RecordedMove {
  readonly address: string;
  /** `venue:hyperliquid` or an EVM chain (CAIP-2). */
  readonly source: string;
  readonly ts: Date;
  readonly kind: PerpMoveKind | EvmMoveKind;
  readonly asset: AssetId;
  readonly side: PerpSide | null;
  /** Perps: coins traded, positive. EVM: signed, negative when it left the wallet. */
  readonly quantity: DecimalString;
  readonly price: DecimalString | null;
  readonly valueUsd: DecimalString | null;
  /** Perps: the signed position after the order. */
  readonly positionAfter: DecimalString | null;
  readonly realizedPnl: DecimalString | null;
  /** Perps: fees paid, positive. */
  readonly fee: DecimalString | null;
  readonly hash: string | null;
}

export type PerpStoryKind = 'opened' | 'added' | 'reduced' | 'closed' | 'flipped' | 'round-trip';
export type EvmStoryKind = 'swapped' | 'sent' | 'received';

/** What a trader did to one perp position in a burst of orders. */
export interface PerpStory {
  readonly type: 'perp';
  readonly kind: PerpStoryKind;
  readonly address: string;
  readonly source: string;
  readonly asset: AssetId;
  /** The side held at the end; for a close or a round trip, the side that was held. */
  readonly side: PerpSide;
  readonly start: Date;
  readonly end: Date;
  readonly orders: number;
  /** Signed positions before the first order and after the last one. */
  readonly positionBefore: DecimalString;
  readonly positionAfter: DecimalString;
  /** USD traded, positive. */
  readonly valueUsd: DecimalString;
  /** Volume-weighted price of the orders. */
  readonly averagePrice: DecimalString | null;
  /** Realised PnL net of fees: only the fees (negative) when nothing was closed. */
  readonly realizedPnl: DecimalString;
  /** Fees paid, positive. */
  readonly fees: DecimalString;
  /** Added and reduced: how much the position grew (positive) or shrank (negative), as a fraction. */
  readonly change: DecimalString | null;
  readonly hash: string | null;
}

/** One EVM leg: an asset that entered (positive) or left (negative) the wallet. */
export interface StoryLeg {
  readonly asset: AssetId;
  readonly quantity: DecimalString;
  readonly valueUsd: DecimalString | null;
}

/** An EVM transaction of a trader: a swap (all its legs) or a transfer. */
export interface EvmStory {
  readonly type: 'evm';
  readonly kind: EvmStoryKind;
  readonly address: string;
  readonly source: string;
  readonly start: Date;
  readonly end: Date;
  readonly legs: readonly StoryLeg[];
  /** The larger of the value that left and the value that entered. */
  readonly valueUsd: DecimalString | null;
  readonly hash: string | null;
}

export type Story = PerpStory | EvmStory;

/** Orders of one position at most this far apart belong to the same story. */
export const STORY_GAP_MS = 4 * 3_600_000;
/** Opening, closing or flipping counts above this share of the trader's money… */
export const NOTABLE_ACCOUNT_SHARE = decimal('0.01');
/** …or above this value, whatever the account. */
export const NOTABLE_VALUE_USD = decimal('50000');
/** Adding or reducing counts above this change of the position, or of the account. */
export const NOTABLE_CHANGE = decimal('0.25');

const ZERO = decimal('0');
const MINUS_ONE = decimal('-1');
const PRICE_PLACES = 12;
const SHARE_PLACES = 6;

function sign(value: DecimalString): number {
  return compareDecimals(value, ZERO);
}

function abs(value: DecimalString): DecimalString {
  return sign(value) < 0 ? multiplyDecimals(value, MINUS_ONE) : value;
}

/** Whether a perp order bought (grew a long or shrank a short) or sold. */
function bought(move: RecordedMove): boolean {
  const grows = move.kind === 'open' || move.kind === 'increase' || move.kind === 'flip';
  return grows === (move.side === 'long');
}

/** The signed position before an order, from the one after it and what it traded. */
function positionBefore(move: RecordedMove): DecimalString {
  const after = move.positionAfter ?? ZERO;
  const delta = bought(move) ? move.quantity : multiplyDecimals(move.quantity, MINUS_ONE);
  return addDecimals(after, multiplyDecimals(delta, MINUS_ONE));
}

export function perpStoryKind(before: DecimalString, after: DecimalString): PerpStoryKind {
  const from = sign(before);
  const to = sign(after);
  if (from === 0) return to === 0 ? 'round-trip' : 'opened';
  if (to === 0) return 'closed';
  if (from !== to) return 'flipped';
  return compareDecimals(abs(after), abs(before)) > 0 ? 'added' : 'reduced';
}

function storySide(before: DecimalString, after: DecimalString, moves: readonly RecordedMove[]): PerpSide {
  const reference = sign(after) === 0 ? before : after;
  if (sign(reference) !== 0) return sign(reference) < 0 ? 'short' : 'long';
  return moves[0]?.side ?? 'long';
}

function perpStory(moves: readonly RecordedMove[]): PerpStory | undefined {
  const first = moves[0];
  const last = moves.at(-1);
  if (!first || !last) return undefined;
  const before = positionBefore(first);
  const after = last.positionAfter ?? ZERO;
  const kind = perpStoryKind(before, after);
  const valueUsd = sumDecimals(moves.map((m) => m.valueUsd ?? ZERO));
  const traded = sumDecimals(moves.map((m) => m.quantity));
  const grew = addDecimals(abs(after), multiplyDecimals(abs(before), MINUS_ONE));
  return {
    type: 'perp',
    kind,
    address: first.address,
    source: first.source,
    asset: first.asset,
    side: storySide(before, after, moves),
    start: first.ts,
    end: last.ts,
    orders: moves.length,
    positionBefore: before,
    positionAfter: after,
    valueUsd,
    averagePrice: divideDecimals(valueUsd, traded, PRICE_PLACES) ?? null,
    realizedPnl: sumDecimals(moves.map((m) => m.realizedPnl ?? ZERO)),
    fees: sumDecimals(moves.map((m) => m.fee ?? ZERO)),
    change: kind === 'added' || kind === 'reduced' ? (divideDecimals(grew, abs(before), SHARE_PLACES) ?? null) : null,
    hash: last.hash,
  };
}

function evmStory(moves: readonly RecordedMove[]): EvmStory | undefined {
  const first = moves[0];
  const last = moves.at(-1);
  if (!first || !last) return undefined;
  const legs = moves.map((m) => ({ asset: m.asset, quantity: m.quantity, valueUsd: m.valueUsd }));
  const valued = (out: boolean): DecimalString =>
    sumDecimals(legs.filter((l) => sign(l.quantity) < 0 === out).map((l) => l.valueUsd ?? ZERO));
  const left = valued(true);
  const entered = valued(false);
  const larger = compareDecimals(left, entered) >= 0 ? left : entered;
  let kind: EvmStoryKind = 'swapped';
  if (first.kind === 'send') kind = 'sent';
  if (first.kind === 'receive') kind = 'received';
  return {
    type: 'evm',
    kind,
    address: first.address,
    source: first.source,
    start: first.ts,
    end: last.ts,
    legs,
    valueUsd: legs.some((l) => l.valueUsd !== null) ? larger : null,
    hash: first.hash,
  };
}

const PERP_KINDS = new Set<string>(['open', 'increase', 'reduce', 'close', 'flip']);

/** Perp orders in bursts per trader and market: a new story after a gap of more than four hours. */
function perpBursts(moves: readonly RecordedMove[]): RecordedMove[][] {
  const sorted = [...moves].sort((a, b) => a.ts.getTime() - b.ts.getTime());
  const open = new Map<string, RecordedMove[]>();
  const bursts: RecordedMove[][] = [];
  for (const move of sorted) {
    const key = `${move.address}|${move.source}|${move.asset}`;
    const burst = open.get(key);
    const previous = burst?.at(-1);
    if (burst && previous && move.ts.getTime() - previous.ts.getTime() <= STORY_GAP_MS) {
      burst.push(move);
    } else {
      const fresh = [move];
      open.set(key, fresh);
      bursts.push(fresh);
    }
  }
  return bursts;
}

/** EVM moves by transaction: the legs of a swap share its hash. */
function evmGroups(moves: readonly RecordedMove[]): RecordedMove[][] {
  const groups = new Map<string, RecordedMove[]>();
  for (const move of moves) {
    const transaction = move.hash ?? move.asset + '@' + String(move.ts.getTime());
    const key = `${move.address}|${move.source}|${transaction}|${move.kind}`;
    const group = groups.get(key);
    if (group) group.push(move);
    else groups.set(key, [move]);
  }
  return [...groups.values()];
}

/** The stories of a set of moves, newest first. */
export function buildStories(moves: readonly RecordedMove[]): Story[] {
  const perps = moves.filter((m) => PERP_KINDS.has(m.kind));
  const evm = moves.filter((m) => !PERP_KINDS.has(m.kind));
  const stories: Story[] = [
    ...perpBursts(perps).flatMap((burst) => perpStory(burst) ?? []),
    ...evmGroups(evm).flatMap((group) => evmStory(group) ?? []),
  ];
  return stories.sort((a, b) => b.end.getTime() - a.end.getTime());
}

/** Share of the trader's money the story moved; null without an account value. */
export function accountShare(story: Story, accountValue: DecimalString | null): DecimalString | null {
  if (accountValue === null || sign(accountValue) <= 0 || story.valueUsd === null) return null;
  const moved =
    story.type === 'perp' && story.kind === 'opened' && story.averagePrice !== null
      ? multiplyDecimals(abs(story.positionAfter), story.averagePrice)
      : story.valueUsd;
  return divideDecimals(moved, accountValue, SHARE_PLACES) ?? null;
}

function bigEnough(story: Story, accountValue: DecimalString | null): boolean {
  if (story.valueUsd !== null && compareDecimals(story.valueUsd, NOTABLE_VALUE_USD) >= 0) return true;
  const share = accountShare(story, accountValue);
  return share !== null && compareDecimals(share, NOTABLE_ACCOUNT_SHARE) >= 0;
}

/**
 * Whether a story is worth showing by default, relative to the trader (ADR 0033): 50,000 $ is noise
 * for a whale and everything for a small trader. Transfers never are; swaps like openings.
 */
export function isNotable(story: Story, accountValue: DecimalString | null): boolean {
  // A transfer moves money between wallets, it is not a bet (often HyperCore ↔ HyperEVM).
  if (story.type === 'evm') return story.kind === 'swapped' && bigEnough(story, accountValue);
  if (story.kind === 'added' || story.kind === 'reduced') {
    const share = accountShare(story, accountValue);
    return (
      (story.change !== null && compareDecimals(abs(story.change), NOTABLE_CHANGE) >= 0) ||
      (share !== null && compareDecimals(share, NOTABLE_CHANGE) >= 0)
    );
  }
  return bigEnough(story, accountValue);
}

/** How the exposure of the traders to one coin changed: long added and short removed count up. */
export interface AssetFlow {
  readonly asset: AssetId;
  /** Signed USD: positive = more long (or less short). */
  readonly netUsd: DecimalString;
  /** Traders whose exposure went up, and down. */
  readonly buyers: number;
  readonly sellers: number;
}

export interface StorySummary {
  readonly traders: number;
  readonly opened: number;
  readonly closed: number;
  /** Coins by size of the net change, largest first. */
  readonly flows: readonly AssetFlow[];
}

/** Signed USD change of exposure of a perp story, at its average price. */
function exposureChange(story: PerpStory): DecimalString {
  if (story.averagePrice === null) return ZERO;
  const coins = addDecimals(story.positionAfter, multiplyDecimals(story.positionBefore, MINUS_ONE));
  return multiplyDecimals(coins, story.averagePrice);
}

interface FlowTotals {
  net: DecimalString;
  buyers: Set<string>;
  sellers: Set<string>;
}

/** What the traders did in a set of stories: how many, what they opened and closed, where money went. */
export function summarizeStories(stories: readonly Story[], maxFlows = 5): StorySummary {
  const flows = new Map<AssetId, FlowTotals>();
  for (const story of stories) {
    if (story.type !== 'perp') continue;
    const change = exposureChange(story);
    const totals = flows.get(story.asset) ?? { net: ZERO, buyers: new Set<string>(), sellers: new Set<string>() };
    totals.net = addDecimals(totals.net, change);
    if (sign(change) > 0) totals.buyers.add(story.address);
    if (sign(change) < 0) totals.sellers.add(story.address);
    flows.set(story.asset, totals);
  }
  const ranked = [...flows.entries()]
    .filter(([, t]) => sign(t.net) !== 0)
    .sort(([, a], [, b]) => compareDecimals(abs(b.net), abs(a.net)))
    .slice(0, maxFlows)
    .map(([asset, t]) => ({ asset, netUsd: t.net, buyers: t.buyers.size, sellers: t.sellers.size }));
  const perps = stories.filter((s): s is PerpStory => s.type === 'perp');
  return {
    traders: new Set(stories.map((s) => s.address)).size,
    opened: perps.filter((s) => s.kind === 'opened' || s.kind === 'flipped').length,
    closed: perps.filter((s) => s.kind === 'closed' || s.kind === 'flipped').length,
    flows: ranked,
  };
}
