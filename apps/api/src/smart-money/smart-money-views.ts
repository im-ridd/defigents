import type {
  CurveWindow,
  FollowedWalletView,
  LeaderboardStats,
  PerpPositionView,
  SmartMoneyLabel,
  TraderAnalysis,
  TraderMove,
  TraderVault,
} from '@defigents/api-contract';
import { z } from 'zod';
import type {
  CandidateRow,
  EventRow,
  FollowedRow,
  PerpPositionRow,
  SmartMoneyListRow,
  TrackedRow,
} from './smart-money-repository.ts';

/** Pure mappings from the smart money rows to the API's views (ADR 0032). */

export const CURVE_WINDOWS: readonly CurveWindow[] = ['day', 'week', 'month', 'allTime'];
const PERP_PREFIX = 'venue:hyperliquid/perp:';
export const HYPERLIQUID_SOURCE = 'venue:hyperliquid';

/** `venue:hyperliquid/perp:BTC` → `BTC`. */
export function coinOf(asset: string): string {
  return asset.startsWith(PERP_PREFIX) ? asset.slice(PERP_PREFIX.length) : asset;
}

/** Postgres numerics may come back as `5.0000`: kept as they are, they are exact decimals. */
export function positionView(row: {
  asset: string;
  side: string;
  size: string;
  entryPrice: string | null;
  value: string;
  unrealizedPnl: string;
  leverage: string | null;
  liquidationPrice: string | null;
}): PerpPositionView {
  return {
    coin: coinOf(row.asset),
    side: row.side === 'short' ? 'short' : 'long',
    size: row.size,
    entryPrice: row.entryPrice,
    valueUsd: row.value,
    unrealizedPnl: row.unrealizedPnl,
    leverage: row.leverage,
    liquidationPrice: row.liquidationPrice,
  };
}

export function leaderboardView(row: CandidateRow): LeaderboardStats {
  return {
    accountValue: row.accountValue,
    pnlWeek: row.pnlWeek,
    pnlMonth: row.pnlMonth,
    roiMonth: row.roiMonth,
    volumeMonth: row.volumeMonth,
    pnlAllTime: row.pnlAllTime,
    roiAllTime: row.roiAllTime,
  };
}

/** The vault an address is, when the candidates list marks it as one. */
export function vaultView(row: CandidateRow): TraderVault | null {
  if (row.vaultName === null || row.vaultLeader === null || row.vaultTvl === null) return null;
  return { name: row.vaultName, leader: row.vaultLeader, tvl: row.vaultTvl, apr: row.vaultApr };
}

const analysisFields = z.object({
  positiveFortnights: z.number(),
  fortnights: z.number(),
  direction: z.enum(['long', 'short', 'neutral', 'flat']),
  openPositions: z.number(),
  style: z.enum(['holder', 'swing', 'day-trader', 'scalper', 'market-maker', 'bot', 'inactive']),
  fillsPerDay: z.string(),
  analyzedAt: z.date(),
});

/** The analysis, when the candidate has one. */
export function analysisView(row: CandidateRow): TraderAnalysis | null {
  const parsed = analysisFields.safeParse(row);
  if (!parsed.success) return null;
  return {
    ...parsed.data,
    return30d: row.return30d,
    return90d: row.return90d,
    maxDrawdown: row.maxDrawdown,
    leverage: row.leverage,
    medianHoldHours: row.medianHoldHours,
    analyzedAt: parsed.data.analyzedAt.toISOString(),
  };
}

export function labelView(row: SmartMoneyListRow): SmartMoneyLabel {
  return {
    source: row.source,
    scope: row.scope === 'evm' ? 'evm' : 'hyperliquid',
    label: row.label,
    pnlUsd: row.pnlUsd,
    roi: row.roi,
    trades: row.trades,
  };
}

const storedCurves = z.record(z.string(), z.array(z.tuple([z.number(), z.string(), z.string()])));

/** The stored curves (`{ week: [[ms, accountValue, pnl], ...] }`), every window present. */
export function curvesView(json: unknown): Record<CurveWindow, [number, string, string][]> {
  const parsed = storedCurves.safeParse(json);
  const curves = parsed.success ? parsed.data : {};
  return {
    day: curves.day ?? [],
    week: curves.week ?? [],
    month: curves.month ?? [],
    allTime: curves.allTime ?? [],
  };
}

/** A chain's name, or its id when the catalog does not know it. */
export function chainList(
  ids: readonly string[] | null,
  names: ReadonlyMap<string, string>,
): { id: string; name: string }[] | null {
  return ids?.map((id) => ({ id, name: names.get(id) ?? id })) ?? null;
}

export interface FollowedParts {
  readonly tracked: TrackedRow | undefined;
  readonly positions: readonly PerpPositionRow[];
  readonly evmValue: string | undefined;
  readonly syncError: string | undefined;
  readonly chainNames: ReadonlyMap<string, string>;
}

export function followedView(row: FollowedRow, parts: FollowedParts): FollowedWalletView {
  const { tracked } = parts;
  const perp =
    tracked?.positionsAt && tracked.perpAccountValue !== null
      ? {
          accountValue: tracked.perpAccountValue,
          pnlWeek: tracked.perpPnlWeek,
          pnlMonth: tracked.perpPnlMonth,
          positions: parts.positions.map(positionView),
          updatedAt: tracked.positionsAt.toISOString(),
        }
      : null;
  return {
    id: row.id,
    address: row.address,
    label: row.label,
    note: row.note,
    createdAt: row.createdAt.toISOString(),
    perp,
    evm: {
      chains: chainList(tracked?.evmChains ?? null, parts.chainNames),
      valueUsd: tracked?.balancesAt ? (parts.evmValue ?? '0') : null,
      updatedAt: tracked?.balancesAt?.toISOString() ?? null,
    },
    error: tracked?.perpError ?? tracked?.evmError ?? parts.syncError ?? null,
  };
}

export interface MoveContext {
  readonly followed: ReadonlyMap<string, FollowedRow>;
  readonly assets: ReadonlyMap<string, { symbol: string | null; logoUrl: string | null }>;
  readonly chainNames: ReadonlyMap<string, string>;
}

const MOVE_KINDS: ReadonlySet<string> = new Set([
  'open',
  'increase',
  'reduce',
  'close',
  'flip',
  'swap',
  'send',
  'receive',
]);

function isMoveKind(kind: string): kind is TraderMove['kind'] {
  return MOVE_KINDS.has(kind);
}

/** A stored move as the feed shows it; undefined for a move of an address no longer followed. */
export function moveView(row: EventRow, context: MoveContext): TraderMove | undefined {
  const followed = context.followed.get(row.address);
  if (!followed || !isMoveKind(row.kind)) return undefined;
  const perp = row.source === HYPERLIQUID_SOURCE;
  const meta = context.assets.get(row.asset);
  let side: TraderMove['side'] = null;
  if (row.side === 'long' || row.side === 'short') side = row.side;
  return {
    ts: row.ts.toISOString(),
    followedId: followed.id,
    address: row.address,
    label: followed.label,
    source: row.source,
    sourceName: perp ? 'Hyperliquid' : (context.chainNames.get(row.source) ?? row.source),
    kind: row.kind,
    asset: row.asset,
    symbol: perp ? coinOf(row.asset) : (meta?.symbol ?? null),
    logoUrl: meta?.logoUrl ?? null,
    side,
    quantity: row.quantity,
    price: row.price,
    valueUsd: row.valueUsd,
    realizedPnl: row.realizedPnl,
    hash: row.hash,
    approximate: row.approximate,
  };
}
