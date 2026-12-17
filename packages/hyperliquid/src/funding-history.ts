import {
  HYPERLIQUID,
  parseAssetId,
  perpCoin,
  type AssetId,
  type FundingHistoryProvider,
  type FundingHistoryRequest,
  type FundingRate,
} from '@defigents/core';
import type { HyperliquidApi } from './api.ts';

const HOUR_MS = 3_600_000;
/** The venue answers at most 500 fundings a request: 500 hours. */
const MAX_HOURS = 500;

export interface HyperliquidFundingHistoryOptions {
  readonly id: string;
  readonly api: HyperliquidApi;
}

/**
 * The hourly funding a Hyperliquid perp paid (Agents 4-4), for the cost of holding it in a
 * backtest. The venue stamps each rate with the hour it is paid at; it accrued over the hour
 * before, which is where the market series keeps it (the live reading of that hour is the same
 * rate, still predicted).
 */
export class HyperliquidFundingHistory implements FundingHistoryProvider {
  readonly id: string;
  readonly venue = 'hyperliquid';
  readonly maxHours = MAX_HOURS;
  readonly #api: HyperliquidApi;

  constructor(options: HyperliquidFundingHistoryOptions) {
    this.id = options.id;
    this.#api = options.api;
  }

  supports(market: AssetId): boolean {
    const parts = parseAssetId(market);
    return parts.chainId === HYPERLIQUID && parts.assetNamespace === 'perp';
  }

  async fundingHistory(request: FundingHistoryRequest): Promise<readonly FundingRate[]> {
    if (!this.supports(request.market)) return [];
    const from = request.from.getTime();
    const to = request.to.getTime();
    // Paid an hour after the hour it accrued over, stamped a few milliseconds past it.
    const raw = await this.#api.fundingHistory(perpCoin(request.market), from + HOUR_MS, to + 2 * HOUR_MS - 1);
    return raw
      .map((r) => ({ at: new Date(Math.round(r.time / HOUR_MS) * HOUR_MS - HOUR_MS), rate: r.fundingRate }))
      .filter((r) => r.at.getTime() >= from && r.at.getTime() <= to)
      .sort((a, b) => a.at.getTime() - b.at.getTime());
  }
}
