import {
  PACIFICA,
  parseAssetId,
  perpCoin,
  type AssetId,
  type FundingHistoryProvider,
  type FundingHistoryRequest,
  type FundingRate,
} from '@defigents/core';
import { systemClock, type Clock } from '@defigents/providers';
import type { PacificaApi } from './api.ts';

const HOUR_MS = 3_600_000;
/** Six weeks: far more than a paper bot ever owes. */
const MAX_HOURS = 1000;

export interface PacificaFundingHistoryOptions {
  readonly id: string;
  readonly api: PacificaApi;
  readonly clock?: Clock | undefined;
}

/**
 * The hourly funding a Pacifica perp paid (Agents 8-5), for the paper bots that trade there. The
 * venue gives its latest hours, the newest first, each stamped a second or two after it was paid: the
 * rate accrued over the hour before, which is where `FundingRate` keeps it.
 */
export class PacificaFundingHistory implements FundingHistoryProvider {
  readonly id: string;
  readonly venue = 'pacifica';
  readonly maxHours = MAX_HOURS;
  readonly #api: PacificaApi;
  readonly #clock: Clock;

  constructor(options: PacificaFundingHistoryOptions) {
    this.id = options.id;
    this.#api = options.api;
    this.#clock = options.clock ?? systemClock;
  }

  supports(market: AssetId): boolean {
    const parts = parseAssetId(market);
    return parts.chainId === PACIFICA && parts.assetNamespace === 'perp';
  }

  async fundingHistory({ market, from, to }: FundingHistoryRequest): Promise<readonly FundingRate[]> {
    if (!this.supports(market)) return [];
    const hours = Math.ceil((this.#clock.now() - from.getTime()) / HOUR_MS) + 1;
    const raw = await this.#api.fundingRates(perpCoin(market), Math.min(MAX_HOURS, Math.max(1, hours)));
    return raw
      .map((r) => ({ at: new Date(Math.round(r.created_at / HOUR_MS) * HOUR_MS - HOUR_MS), rate: r.funding_rate }))
      .filter((r) => r.at.getTime() >= from.getTime() && r.at.getTime() <= to.getTime())
      .sort((a, b) => a.at.getTime() - b.at.getTime());
  }
}
