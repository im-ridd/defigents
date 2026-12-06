import type { MarketResponse } from '@defigents/api-contract';
import { HYPERLIQUID, perpAssetId, WHOLE_MARKET } from '@defigents/core';
import type { SessionContext } from '../auth/session.ts';
import { NotFoundError } from '../errors.ts';
import type { MarketRepository } from './market-repository.ts';
import {
  coinsView,
  fearGreedView,
  fedView,
  regimesView,
  Snapshot,
  stablecoinsView,
  volatilityView,
  type MarketSnapshots,
} from './market-views.ts';
import type { PositioningRepository } from './positioning-repository.ts';
import type { AssetMeta } from './positioning-views.ts';

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
/** The newest figure of a series counts if it is at most this old (the daily ones are a day old). */
const FRESH_MS = 3 * DAY_MS;
/** An hourly figure counts as "a day ago" when it is at most this much older. */
const HOURLY_SLACK_MS = 3 * HOUR_MS;
/** A daily figure counts as "a week ago" (or a month) when it is at most this much older. */
const DAILY_SLACK_MS = DAY_MS + 2 * HOUR_MS;
/** Fear and greed of the last month. */
const HISTORY_MS = 30 * DAY_MS;

export interface MarketDeps {
  readonly market: MarketRepository;
  readonly positioning: PositioningRepository;
  readonly membershipRole: (userId: string, tenantId: string) => Promise<string | undefined>;
  readonly assetMeta: (ids: readonly string[]) => Promise<AssetMeta>;
  /** Injected in tests. */
  readonly now?: (() => Date) | undefined;
}

/**
 * The market tab (ADR 0034, SM-2c): public figures of the whole market and of the most traded
 * coins, compared with a day, a week and a month ago, and the best traders' side next to the crowd's.
 */
export class MarketService {
  readonly #deps: MarketDeps;

  constructor(deps: MarketDeps) {
    this.#deps = deps;
  }

  async #snapshots(now: Date): Promise<MarketSnapshots> {
    const repo = this.#deps.market;
    const back = (ago: number, slack: number): Promise<Snapshot> =>
      repo
        .latestBetween(new Date(now.getTime() - ago - slack), new Date(now.getTime() - ago))
        .then((rows) => new Snapshot(rows));
    const [latest, dayAgo, weekAgo, monthAgo] = await Promise.all([
      back(0, FRESH_MS),
      back(DAY_MS, HOURLY_SLACK_MS),
      back(7 * DAY_MS, DAILY_SLACK_MS),
      back(30 * DAY_MS, DAILY_SLACK_MS),
    ]);
    return { now: latest, dayAgo, weekAgo, monthAgo };
  }

  async overview(session: SessionContext, tenantId: string): Promise<MarketResponse> {
    const role = await this.#deps.membershipRole(session.userId, tenantId);
    if (role === undefined) throw new NotFoundError('Workspace not found');
    const now = this.#deps.now?.() ?? new Date();
    const [snapshots, history, reading] = await Promise.all([
      this.#snapshots(now),
      this.#deps.market.series('alternative.me', 'fear-greed', WHOLE_MARKET, new Date(now.getTime() - HISTORY_MS)),
      this.#deps.positioning.readingBetween(new Date(now.getTime() - DAY_MS), now),
    ]);
    const coins = snapshots.now.rows.filter((r) => r.venue === 'hyperliquid' && r.metric === 'volume-24h');
    const meta = await this.#deps.assetMeta(coins.map((r) => perpAssetId(HYPERLIQUID, r.subject)));
    const updated = snapshots.now.rows.reduce<Date | null>(
      (last, r) => (last === null || r.updatedAt > last ? r.updatedAt : last),
      null,
    );
    return {
      updatedAt: updated?.toISOString() ?? null,
      regimes: regimesView(snapshots.now),
      fearGreed: fearGreedView(snapshots, history),
      stablecoins: stablecoinsView(snapshots),
      volatility: volatilityView(snapshots),
      fed: fedView(snapshots.now, now.toISOString().slice(0, 10)),
      coins: coinsView(snapshots, reading?.rows ?? [], meta),
    };
  }
}
