import type { MarketResponse } from '@defigents/api-contract';
import {
  describedCoins,
  FigureIndex,
  HYPERLIQUID,
  LIQUIDATION_METRICS,
  marketReading,
  marketSignals,
  perpAssetId,
  READING_WINDOWS,
  sidesOfCoins,
  WHOLE_MARKET,
} from '@defigents/core';
import type { SessionContext } from '../auth/session.ts';
import { NotFoundError } from '../errors.ts';
import type { MarketRepository } from './market-repository.ts';
import {
  coinbasePremiumView,
  coinsView,
  DOMINANCE,
  dominanceView,
  fearGreedView,
  fedView,
  liquidationsView,
  optionsView,
  regimesView,
  signalsView,
  stablecoinsView,
  trackRecordView,
  volatilityView,
  type MarketSnapshots,
} from './market-views.ts';
import type { AssetMeta } from './positioning-views.ts';

const DAY_MS = READING_WINDOWS.dayMs;
/** A daily figure counts as "a week ago" (or a month) when it is at most this much older. */
const DAILY_SLACK_MS = DAY_MS + 2 * 3_600_000;
/** Fear and greed, and bitcoin's share, of the last month. */
const HISTORY_MS = 30 * DAY_MS;
/** The track record covers the signals of the last 90 days. */
const TRACK_RECORD_MS = 90 * DAY_MS;

export interface MarketDeps {
  readonly market: MarketRepository;
  readonly membershipRole: (userId: string, tenantId: string) => Promise<string | undefined>;
  readonly assetMeta: (ids: readonly string[]) => Promise<AssetMeta>;
  /** Injected in tests. */
  readonly now?: (() => Date) | undefined;
}

/**
 * The market tab (ADR 0034, SM-2c/2d): public figures of the whole market and of the most traded
 * coins, compared with a day, a week and a month ago; the best traders' side next to the crowd's;
 * the signals that fire now and how the recorded ones went.
 */
export class MarketService {
  readonly #deps: MarketDeps;

  constructor(deps: MarketDeps) {
    this.#deps = deps;
  }

  /** The snapshots, and when the newest figure was written. */
  async #snapshots(now: number): Promise<{ snapshots: MarketSnapshots; updatedAt: Date | null }> {
    const repo = this.#deps.market;
    const back = async (ago: number, slack: number): Promise<FigureIndex> =>
      new FigureIndex(await repo.latestBetween(new Date(now - ago - slack), new Date(now - ago)));
    const rows = await repo.latestBetween(new Date(now - READING_WINDOWS.freshMs), new Date(now));
    const updatedAt = rows.reduce<Date | null>(
      (last, r) => (last === null || r.updatedAt > last ? r.updatedAt : last),
      null,
    );
    const [dayAgo, weekAgo, monthAgo, sums] = await Promise.all([
      back(DAY_MS, READING_WINDOWS.daySlackMs),
      back(7 * DAY_MS, DAILY_SLACK_MS),
      back(30 * DAY_MS, DAILY_SLACK_MS),
      repo.sumsBetween(LIQUIDATION_METRICS, new Date(now - DAY_MS), new Date(now)),
    ]);
    const liquidations = new FigureIndex(sums);
    return { snapshots: { now: new FigureIndex(rows), dayAgo, weekAgo, monthAgo, liquidations }, updatedAt };
  }

  async overview(session: SessionContext, tenantId: string): Promise<MarketResponse> {
    const role = await this.#deps.membershipRole(session.userId, tenantId);
    if (role === undefined) throw new NotFoundError('Workspace not found');
    const now = (this.#deps.now?.() ?? new Date()).getTime();
    const repo = this.#deps.market;
    const [{ snapshots, updatedAt }, history, dominance, positioning, observations] = await Promise.all([
      this.#snapshots(now),
      repo.series('alternative.me', 'fear-greed', WHOLE_MARKET, new Date(now - HISTORY_MS)),
      repo.series(DOMINANCE.venue, DOMINANCE.metric, DOMINANCE.coin, new Date(now - HISTORY_MS)),
      repo.positioning(new Date(now - DAY_MS), new Date(now)),
      repo.observations(new Date(now - TRACK_RECORD_MS).toISOString().slice(0, 10)),
    ]);
    const coins = describedCoins(snapshots.now);
    const meta = await this.#deps.assetMeta(coins.map((coin) => perpAssetId(HYPERLIQUID, coin)));
    const sides = sidesOfCoins(coins, positioning);
    const signals = marketSignals(marketReading(snapshots.now, snapshots.dayAgo, sides, snapshots.liquidations));
    const first = observations.reduce<Date | null>(
      (min, o) => (min === null || o.detectedAt < min ? o.detectedAt : min),
      null,
    );
    return {
      updatedAt: updatedAt?.toISOString() ?? null,
      regimes: regimesView(snapshots.now),
      fearGreed: fearGreedView(snapshots, history),
      stablecoins: stablecoinsView(snapshots),
      dominance: dominanceView(snapshots, dominance),
      volatility: volatilityView(snapshots),
      coinbasePremium: coinbasePremiumView(snapshots),
      options: optionsView(snapshots),
      liquidations: liquidationsView(snapshots.liquidations),
      fed: fedView(snapshots.now, new Date(now).toISOString().slice(0, 10)),
      coins: coinsView(snapshots, positioning, meta),
      signals: signalsView(signals),
      trackRecord: { since: first?.toISOString() ?? null, rules: trackRecordView(observations) },
    };
  }
}
