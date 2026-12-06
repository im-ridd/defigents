import type { CoinPositioningView, PositionedTraderView, PositioningSideView } from '@defigents/api-contract';
import {
  addDecimals,
  compareDecimals,
  decimal,
  divideDecimals,
  multiplyDecimals,
  netExposure,
  type CoinPositioning,
  type DecimalString,
} from '@defigents/core';
import type { CandidatePositionRow, HistoryRow, PositioningReading } from './positioning-repository.ts';
import type { FollowedRow, PerpPositionRow } from './smart-money-repository.ts';
import { coinOf } from './smart-money-views.ts';

const SHARE_PLACES = 6;
const MINUS_ONE = decimal('-1');

export type AssetMeta = ReadonlyMap<string, { symbol: string | null; logoUrl: string | null }>;

function assetView(asset: string, meta: AssetMeta): { asset: string; symbol: string; logoUrl: string | null } {
  return { asset, symbol: coinOf(asset), logoUrl: meta.get(asset)?.logoUrl ?? null };
}

function sideView(coin: CoinPositioning): PositioningSideView {
  return {
    longs: coin.longs,
    shorts: coin.shorts,
    longUsd: coin.longUsd,
    shortUsd: coin.shortUsd,
    netUsd: netExposure(coin),
  };
}

function rowNet(row: Pick<HistoryRow, 'longUsd' | 'shortUsd'>): DecimalString {
  return netExposure({ longUsd: decimal(row.longUsd), shortUsd: decimal(row.shortUsd) });
}

/** Net now minus net at an earlier reading (a coin missing from it was held by no one then). */
function changeSince(asset: string, now: DecimalString, reading: PositioningReading | null): DecimalString | null {
  if (reading === null) return null;
  const then = reading.rows.find((r) => r.asset === asset);
  return addDecimals(now, multiplyDecimals(then ? rowNet(then) : decimal('0'), MINUS_ONE));
}

function gross(coin: CoinPositioning | undefined): DecimalString {
  return coin ? addDecimals(coin.longUsd, coin.shortUsd) : decimal('0');
}

export interface PositioningInput {
  readonly top: readonly CoinPositioning[];
  readonly followed: readonly CoinPositioning[];
  readonly dayAgo: PositioningReading | null;
  readonly weekAgo: PositioningReading | null;
  readonly meta: AssetMeta;
}

/** Every coin held by the best candidates or the followed wallets, the most held first. */
export function coinsView(input: PositioningInput): CoinPositioningView[] {
  const top = new Map(input.top.map((c) => [c.asset, c]));
  const followed = new Map(input.followed.map((c) => [c.asset, c]));
  const assets = [...new Set([...top.keys(), ...followed.keys()])];
  const held = (asset: string): DecimalString => addDecimals(gross(top.get(asset)), gross(followed.get(asset)));
  return assets
    .toSorted((a, b) => compareDecimals(held(b), held(a)) || a.localeCompare(b))
    .map((asset) => {
      const t = top.get(asset);
      const f = followed.get(asset);
      const net = t ? netExposure(t) : decimal('0');
      return {
        ...assetView(asset, input.meta),
        top: t
          ? {
              ...sideView(t),
              change24h: changeSince(asset, net, input.dayAgo),
              change7d: changeSince(asset, net, input.weekAgo),
            }
          : null,
        followed: f ? sideView(f) : null,
      };
    });
}

/** A followed wallet's position, with the account it weighs on. */
export interface FollowedPosition {
  readonly position: PerpPositionRow;
  readonly followed: FollowedRow;
  readonly accountValue: string | null;
}

function share(value: string, account: string | null): DecimalString | null {
  if (account === null || compareDecimals(decimal(account), decimal('0')) <= 0) return null;
  return divideDecimals(decimal(value), decimal(account), SHARE_PLACES) ?? null;
}

function side(value: string): 'long' | 'short' {
  return value === 'short' ? 'short' : 'long';
}

/** The traders positioned on one coin: best candidates and followed wallets, once each, largest first. */
export function tradersView(
  top: readonly CandidatePositionRow[],
  followed: readonly FollowedPosition[],
): PositionedTraderView[] {
  const traders = new Map<string, PositionedTraderView>();
  for (const p of top) {
    traders.set(p.address, {
      address: p.address,
      name: p.displayName,
      followedId: null,
      top: true,
      side: side(p.side),
      valueUsd: p.value,
      accountShare: share(p.value, p.accountValue),
      entryPrice: p.entryPrice,
      unrealizedPnl: p.unrealizedPnl,
      leverage: p.leverage,
    });
  }
  for (const { position: p, followed: f, accountValue } of followed) {
    // The followed wallet is read every minute: its position is the fresher one.
    traders.set(p.address, {
      address: p.address,
      name: f.label,
      followedId: f.id,
      top: traders.has(p.address),
      side: side(p.side),
      valueUsd: p.value,
      accountShare: share(p.value, accountValue),
      entryPrice: p.entryPrice,
      unrealizedPnl: p.unrealizedPnl,
      leverage: p.leverage,
    });
  }
  return [...traders.values()].sort((a, b) => compareDecimals(decimal(b.valueUsd), decimal(a.valueUsd)));
}
