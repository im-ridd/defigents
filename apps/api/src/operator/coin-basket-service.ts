import type {
  CoinBasketResponse,
  CoinBasketSummary,
  OperatorCoinBasketsResponse,
  StartCoinBasketBody,
} from '@defigents/api-contract';
import type { FundingTrialRow } from '@defigents/db';
import {
  BASKET_CAPITAL,
  COIN_BASKET,
  CoinBasket,
  firstReviewOf,
  InvalidCoinBasketError,
  newCoinBasket,
  parseCoinBasketConfig,
  stopPriceOf,
  type CoinBasketConfig,
  type CoinBasketState,
} from '@defigents/strategies';
import type { SessionContext } from '../auth/session.ts';
import {
  heldSummary,
  isoOf,
  isoOrNull,
  positionViews,
  TrialDesk,
  type HeldCoinsTrials,
  type TrialDeskDeps,
} from './held-coins.ts';

/** The simulated baskets of coins on the operator page (Agents 7, ADR 0048). */

export type CoinBaskets = HeldCoinsTrials<CoinBasketConfig>;

export interface CoinBasketServiceDeps extends TrialDeskDeps {
  readonly baskets: CoinBaskets;
}

/** A basket read back: the state is the worker's own, saved as it was. */
function basketOf(row: FundingTrialRow): { config: CoinBasketConfig; state: CoinBasketState; basket: CoinBasket } {
  const config = parseCoinBasketConfig(row.config);
  const state = (row.state as CoinBasketState | null) ?? newCoinBasket(config, row.createdAt.getTime());
  return { config, state, basket: new CoinBasket(state, config) };
}

function summaryOf(row: FundingTrialRow, now: Date): CoinBasketSummary {
  const { config, state, basket } = basketOf(row);
  return {
    ...heldSummary(row, config.capital, basket, state),
    nextReviewAt: row.status === 'running' ? isoOf(basket.nextReview(now.getTime())) : null,
    passed: state.passed,
  };
}

export class CoinBasketService {
  readonly #desk: TrialDesk<CoinBasketConfig>;

  constructor({ baskets, ...deps }: CoinBasketServiceDeps) {
    this.#desk = new TrialDesk(baskets, deps, (message) => new InvalidCoinBasketError(message));
  }

  async overview(session: SessionContext): Promise<OperatorCoinBasketsResponse> {
    const rows = await this.#desk.recent(session);
    const now = this.#desk.now();
    return {
      available: this.#desk.available,
      capital: BASKET_CAPITAL,
      firstReviewAt: isoOf(firstReviewOf(now.getTime())),
      baskets: rows.map((row) => summaryOf(row, now)),
    };
  }

  async start(session: SessionContext, body: StartCoinBasketBody): Promise<CoinBasketSummary> {
    const row = await this.#desk.start(session, () => parseCoinBasketConfig({ kind: COIN_BASKET, ...body }));
    return summaryOf(row, this.#desk.now());
  }

  async stop(session: SessionContext, id: string): Promise<CoinBasketSummary> {
    return summaryOf(await this.#desk.stop(session, id), this.#desk.now());
  }

  async basket(session: SessionContext, id: string): Promise<CoinBasketResponse> {
    const { row, curve, events } = await this.#desk.page(session, id);
    const { state } = basketOf(row);
    return {
      ...summaryOf(row, this.#desk.now()),
      positions: positionViews(state, stopPriceOf),
      ranking: [...state.ranking],
      rankedOn: isoOrNull(state.rankedOn),
      estimatedHours: state.estimatedHours,
      curve,
      events,
    };
  }
}
