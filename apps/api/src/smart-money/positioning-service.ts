import type { PositioningCoinResponse, PositioningResponse } from '@defigents/api-contract';
import { decimal, HYPERLIQUID, netExposure, perpAssetId, positioningOf, type HeldPosition } from '@defigents/core';
import type { TenantContext } from '@defigents/db';
import type { SessionContext } from '../auth/session.ts';
import { NotFoundError } from '../errors.ts';
import type { PositioningRepository } from './positioning-repository.ts';
import { coinsView, tradersView, type AssetMeta, type FollowedPosition } from './positioning-views.ts';
import type { PerpPositionRow, SmartMoneyRepository } from './smart-money-repository.ts';
import { coinOf } from './smart-money-views.ts';

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
/** A reading counts as "a day ago" (or a week) when it is at most this much older. */
const READING_SLACK_MS = 3 * HOUR_MS;
/** The coin page shows a week of readings. */
const COIN_HISTORY_MS = 7 * DAY_MS;

export interface PositioningDeps {
  readonly positioning: PositioningRepository;
  readonly smartMoney: SmartMoneyRepository;
  readonly membershipRole: (userId: string, tenantId: string) => Promise<string | undefined>;
  readonly assetMeta: (ids: readonly string[]) => Promise<AssetMeta>;
  /** Injected in tests. */
  readonly now?: (() => Date) | undefined;
}

function held(position: Pick<PerpPositionRow, 'address' | 'asset' | 'side' | 'value'>): HeldPosition {
  return {
    address: position.address,
    asset: position.asset,
    side: position.side === 'short' ? 'short' : 'long',
    value: decimal(position.value),
  };
}

/**
 * Positioning (ADR 0033, SM-2b): how the best analysed candidates and the workspace's followed
 * wallets are positioned on each coin, and who holds what on one coin.
 */
export class PositioningService {
  readonly #deps: PositioningDeps;

  constructor(deps: PositioningDeps) {
    this.#deps = deps;
  }

  async #access(session: SessionContext, tenantId: string): Promise<TenantContext> {
    const role = await this.#deps.membershipRole(session.userId, tenantId);
    if (role === undefined) throw new NotFoundError('Workspace not found');
    return { tenantId, userId: session.userId };
  }

  /** The followed wallets with their open positions and account values. */
  async #followed(ctx: TenantContext): Promise<FollowedPosition[]> {
    const rows = await this.#deps.smartMoney.followed(ctx);
    const addresses = rows.map((r) => r.address);
    const [positions, tracked] = await Promise.all([
      this.#deps.smartMoney.positions(addresses),
      this.#deps.smartMoney.tracked(addresses),
    ]);
    const byAddress = new Map(rows.map((r) => [r.address, r]));
    return positions.flatMap((position) => {
      const followed = byAddress.get(position.address);
      const accountValue = tracked.get(position.address)?.perpAccountValue ?? null;
      return followed ? [{ position, followed, accountValue }] : [];
    });
  }

  async overview(session: SessionContext, tenantId: string): Promise<PositioningResponse> {
    const ctx = await this.#access(session, tenantId);
    const now = this.#deps.now?.() ?? new Date();
    const at = (ago: number): Date => new Date(now.getTime() - ago);
    const repo = this.#deps.positioning;
    const [top, followed, latest, dayAgo, weekAgo] = await Promise.all([
      repo.topPositions(),
      this.#followed(ctx),
      repo.readingBetween(at(DAY_MS), now),
      repo.readingBetween(at(DAY_MS + READING_SLACK_MS), at(DAY_MS)),
      repo.readingBetween(at(7 * DAY_MS + READING_SLACK_MS), at(7 * DAY_MS)),
    ]);
    const topCoins = positioningOf(top.map(held));
    const followedCoins = positioningOf(followed.map((p) => held(p.position)));
    const assets = [...new Set([...topCoins, ...followedCoins].map((c) => c.asset))];
    const readAt = top.reduce<Date | null>((last, p) => (last === null || p.readAt > last ? p.readAt : last), null);
    return {
      updatedAt: readAt?.toISOString() ?? null,
      topTraders: latest?.traders ?? 0,
      followedTraders: new Set(followed.map((p) => p.position.address)).size,
      coins: coinsView({
        top: topCoins,
        followed: followedCoins,
        dayAgo,
        weekAgo,
        meta: await this.#deps.assetMeta(assets),
      }),
    };
  }

  async coin(session: SessionContext, tenantId: string, coin: string): Promise<PositioningCoinResponse> {
    const ctx = await this.#access(session, tenantId);
    const asset = perpAssetId(HYPERLIQUID, coin);
    const now = this.#deps.now?.() ?? new Date();
    const repo = this.#deps.positioning;
    const [top, followed, history, meta] = await Promise.all([
      repo.topPositions(asset),
      this.#followed(ctx),
      repo.coinHistory(asset, new Date(now.getTime() - COIN_HISTORY_MS)),
      this.#deps.assetMeta([asset]),
    ]);
    return {
      asset,
      symbol: coinOf(asset),
      logoUrl: meta.get(asset)?.logoUrl ?? null,
      history: history.map((r) => ({
        ts: r.ts.toISOString(),
        longs: r.longs,
        shorts: r.shorts,
        netUsd: netExposure({ longUsd: decimal(r.longUsd), shortUsd: decimal(r.shortUsd) }),
      })),
      traders: tradersView(
        top,
        followed.filter((p) => p.position.asset === asset),
      ),
    };
  }
}
