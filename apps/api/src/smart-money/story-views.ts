import type { StorySummaryView, StoryView } from '@defigents/api-contract';
import {
  accountShare,
  addDecimals,
  assetId,
  compareDecimals,
  decimal,
  divideDecimals,
  isNotable,
  multiplyDecimals,
  parseAssetId,
  type AssetFlow,
  type AssetId,
  type DecimalString,
  type PerpStory,
  type RecordedMove,
  type Story,
  type StorySummary,
} from '@defigents/core';
import type { EventRow, FollowedRow, PerpPositionRow } from './smart-money-repository.ts';
import { coinOf, HYPERLIQUID_SOURCE } from './smart-money-views.ts';

const RECORDED_KINDS = new Set<string>(['open', 'increase', 'reduce', 'close', 'flip', 'swap', 'send', 'receive']);
const MOVE_PLACES = 6;

function asAssetId(value: string): AssetId {
  const parts = parseAssetId(value);
  return assetId(parts.chainId, parts.assetNamespace, parts.assetReference);
}

function optionalDecimal(value: string | null): DecimalString | null {
  return value === null ? null : decimal(value);
}

/** A stored move as the stories read it; undefined when the row is not a move they know. */
export function recordedMove(row: EventRow): RecordedMove | undefined {
  if (!RECORDED_KINDS.has(row.kind)) return undefined;
  try {
    return {
      address: row.address,
      source: row.source,
      ts: row.ts,
      kind: row.kind as RecordedMove['kind'],
      asset: asAssetId(row.asset),
      side: row.side === 'long' || row.side === 'short' ? row.side : null,
      quantity: decimal(row.quantity),
      price: optionalDecimal(row.price),
      valueUsd: optionalDecimal(row.valueUsd),
      positionAfter: optionalDecimal(row.positionAfter),
      realizedPnl: optionalDecimal(row.realizedPnl),
      fee: optionalDecimal(row.fee),
      hash: row.hash,
    };
  } catch {
    // A malformed row only loses itself.
    return undefined;
  }
}

export interface StoryContext {
  readonly followed: ReadonlyMap<string, FollowedRow>;
  readonly assets: ReadonlyMap<string, { symbol: string | null; logoUrl: string | null }>;
  readonly chainNames: ReadonlyMap<string, string>;
  /** Hyperliquid account plus EVM tokens of each address, when known. */
  readonly accounts: ReadonlyMap<string, DecimalString>;
  /** Open positions by `address|asset`. */
  readonly positions: ReadonlyMap<string, PerpPositionRow>;
}

export function positionKey(address: string, asset: string): string {
  return `${address}|${asset}`;
}

function assetView(
  asset: string,
  context: StoryContext,
): { asset: string; symbol: string | null; logoUrl: string | null } {
  const meta = context.assets.get(asset);
  const perp = asset.startsWith(`${HYPERLIQUID_SOURCE}/`);
  return { asset, symbol: perp ? coinOf(asset) : (meta?.symbol ?? null), logoUrl: meta?.logoUrl ?? null };
}

/** How a still-open position went since the story: price move signed for the trader. */
function nowView(story: PerpStory, position: PerpPositionRow | undefined): NonNullable<StoryView['perp']>['now'] {
  if (position?.side !== story.side || story.averagePrice === null) return null;
  const mark = divideDecimals(decimal(position.value), decimal(position.size), 12);
  if (mark === undefined) return null;
  const moved = divideDecimals(
    addDecimals(mark, multiplyDecimals(story.averagePrice, decimal('-1'))),
    story.averagePrice,
    MOVE_PLACES,
  );
  if (moved === undefined) return null;
  return {
    markPrice: mark,
    move: story.side === 'long' ? moved : multiplyDecimals(moved, decimal('-1')),
    unrealizedPnl: position.unrealizedPnl,
  };
}

function perpView(story: PerpStory, context: StoryContext): NonNullable<StoryView['perp']> {
  const position = context.positions.get(positionKey(story.address, story.asset));
  const open = compareDecimals(story.positionAfter, decimal('0')) !== 0;
  return {
    ...assetView(story.asset, context),
    side: story.side,
    orders: story.orders,
    positionBefore: story.positionBefore,
    positionAfter: story.positionAfter,
    averagePrice: story.averagePrice,
    realizedPnl: story.realizedPnl,
    fees: story.fees,
    change: story.change,
    leverage: open ? (position?.leverage ?? null) : null,
    now: open ? nowView(story, position) : null,
  };
}

function storyId(story: Story): string {
  const what = story.type === 'perp' ? story.asset : (story.hash ?? '');
  return [story.address, story.source, what, String(story.end.getTime())].join('|');
}

export function storyView(story: Story, context: StoryContext): StoryView | undefined {
  const followed = context.followed.get(story.address);
  if (!followed) return undefined;
  const account = context.accounts.get(story.address) ?? null;
  return {
    id: storyId(story),
    followedId: followed.id,
    address: story.address,
    label: followed.label,
    kind: story.kind,
    source: story.source,
    sourceName:
      story.source === HYPERLIQUID_SOURCE ? 'Hyperliquid' : (context.chainNames.get(story.source) ?? story.source),
    start: story.start.toISOString(),
    end: story.end.toISOString(),
    perp: story.type === 'perp' ? perpView(story, context) : null,
    legs:
      story.type === 'evm'
        ? story.legs.map((l) => ({ ...assetView(l.asset, context), quantity: l.quantity, valueUsd: l.valueUsd }))
        : [],
    valueUsd: story.valueUsd,
    accountShare: accountShare(story, account),
    notable: isNotable(story, account),
    hash: story.hash,
  };
}

function flowView(flow: AssetFlow, context: StoryContext): StorySummaryView['flows'][number] {
  return { ...assetView(flow.asset, context), netUsd: flow.netUsd, buyers: flow.buyers, sellers: flow.sellers };
}

export function summaryView(summary: StorySummary, since: Date, context: StoryContext): StorySummaryView {
  return {
    since: since.toISOString(),
    traders: summary.traders,
    opened: summary.opened,
    closed: summary.closed,
    flows: summary.flows.map((f) => flowView(f, context)),
  };
}
