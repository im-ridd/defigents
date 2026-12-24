import { randomUUID } from 'node:crypto';
import type {
  BasketPositionView,
  CoinBasketResponse,
  CoinBasketSummary,
  FundingTrialEvent,
  OperatorCoinBasketsResponse,
  StartCoinBasketBody,
} from '@defigents/api-contract';
import { compareDecimals, roundDecimal } from '@defigents/core';
import type { FundingEquityRow, FundingEventRow, FundingTrialRow } from '@defigents/db';
import {
  BASKET_CAPITAL,
  COIN_BASKET,
  CoinBasket,
  firstReviewOf,
  InvalidCoinBasketError,
  newCoinBasket,
  parseCoinBasketConfig,
  resultOfPosition,
  stopPriceOf,
  valueOfPosition,
  type BasketPosition,
  type BasketSide,
  type CoinBasketConfig,
  type CoinBasketState,
} from '@defigents/strategies';
import type { SessionContext } from '../auth/session.ts';
import { NotFoundError } from '../errors.ts';
import type { FundingStepper } from './funding-trial-service.ts';
import { curveView, eventViews, rowView } from './funding-views.ts';

/**
 * The simulated baskets of coins on the operator page (Agents 7, ADR 0048): like the funding trials, the
 * API records a start or a stop and the worker does the rest. Only the platform's own account sees them.
 */

const RECENT_BASKETS = 20;
/** A Monday can write some thirty of them. */
const RECENT_EVENTS = 120;
/** Points of the curve: half a year has one an hour, many more than a chart can show. */
const MOST_POINTS = 500;
/** How the events of one step are told: what was decided, then the orders. */
const EVENT_ORDER: readonly FundingTrialEvent['kind'][] = ['stopped', 'reviewed', 'closed', 'opened'];

export interface CoinBaskets {
  recent(limit: number): Promise<FundingTrialRow[]>;
  /** The ones going on, or closing. */
  open(): Promise<FundingTrialRow[]>;
  one(id: string): Promise<FundingTrialRow | undefined>;
  curve(id: string): Promise<FundingEquityRow[]>;
  log(id: string, limit: number): Promise<FundingEventRow[]>;
  /** False when too many trials are open. */
  start(id: string, config: CoinBasketConfig): Promise<boolean>;
  /** False when it was not running. */
  stop(id: string): Promise<boolean>;
}

export interface CoinBasketServiceDeps {
  readonly baskets: CoinBaskets;
  /** Undefined where the API has no queue to the worker (development without Valkey). */
  readonly stepper: FundingStepper | undefined;
  readonly isOperator: (userId: string) => Promise<boolean>;
  readonly newId?: () => string;
  readonly now?: () => Date;
}

/** A basket read back: the state is the worker's own, saved as it was. */
function basketOf(row: FundingTrialRow): { config: CoinBasketConfig; state: CoinBasketState; basket: CoinBasket } {
  const config = parseCoinBasketConfig(row.config);
  const state = (row.state as CoinBasketState | null) ?? newCoinBasket(config, row.createdAt.getTime());
  return { config, state, basket: new CoinBasket(state, config) };
}

const isoOf = (at: number): string => new Date(at).toISOString();
const isoOrNull = (at: number | null): string | null => (at === null ? null : isoOf(at));

function summaryOf(row: FundingTrialRow, now: Date): CoinBasketSummary {
  const { config, state, basket } = basketOf(row);
  const { funding, fees, crossing, traded, positions } = state.account;
  const held = (side: BasketSide): number => positions.filter((p) => p.side === side).length;
  return {
    ...rowView(row),
    capital: config.capital,
    equity: basket.account.equity(),
    result: basket.result(),
    tradingSince: isoOrNull(state.tradingSince),
    nextReviewAt: row.status === 'running' ? isoOf(basket.nextReview(now.getTime())) : null,
    passed: state.passed,
    funding,
    fees,
    crossing,
    traded,
    stops: state.stops,
    long: held('long'),
    short: held('short'),
    fall: basket.fall(),
    deepest: state.deepest,
  };
}

function positionView(position: BasketPosition): BasketPositionView {
  const { coin, side, size, entry, mark, openedAt } = position;
  return {
    coin,
    side,
    size,
    value: roundDecimal(valueOfPosition(position), 2),
    entry,
    mark,
    stop: stopPriceOf(position),
    openedAt: isoOf(openedAt),
    ...resultOfPosition(position),
  };
}

/** The longs first, then the ones with more money in. */
const inShownOrder = (a: BasketPosition, b: BasketPosition): number =>
  a.side.localeCompare(b.side) ||
  compareDecimals(valueOfPosition(b), valueOfPosition(a)) ||
  a.coin.localeCompare(b.coin);

/** One hour out of every few, counted back from the last. */
function thinned(rows: readonly FundingEquityRow[]): FundingEquityRow[] {
  const every = Math.ceil(rows.length / MOST_POINTS);
  return rows.filter((_, i) => (rows.length - 1 - i) % every === 0);
}

/** The events of a step share their time: put in the order they are read in. */
function inOrder(events: readonly FundingTrialEvent[]): FundingTrialEvent[] {
  const rank = ({ kind }: FundingTrialEvent): number => {
    const place = EVENT_ORDER.indexOf(kind);
    return place < 0 ? EVENT_ORDER.length : place;
  };
  return [...events].sort(
    (a, b) => b.at.localeCompare(a.at) || rank(a) - rank(b) || a.message.localeCompare(b.message),
  );
}

export class CoinBasketService {
  readonly #deps: CoinBasketServiceDeps;
  readonly #newId: () => string;
  readonly #now: () => Date;

  constructor(deps: CoinBasketServiceDeps) {
    this.#deps = deps;
    this.#newId = deps.newId ?? randomUUID;
    this.#now = deps.now ?? (() => new Date());
  }

  async overview(session: SessionContext): Promise<OperatorCoinBasketsResponse> {
    await this.#operator(session);
    const rows = await this.#deps.baskets.recent(RECENT_BASKETS);
    const now = this.#now();
    return {
      available: this.#deps.stepper !== undefined,
      capital: BASKET_CAPITAL,
      firstReviewAt: isoOf(firstReviewOf(now.getTime())),
      baskets: rows.map((row) => summaryOf(row, now)),
    };
  }

  async start(session: SessionContext, body: StartCoinBasketBody): Promise<CoinBasketSummary> {
    await this.#operator(session);
    const { stepper, baskets } = this.#deps;
    if (stepper === undefined) throw new InvalidCoinBasketError('Trials need the worker, which is not reachable');
    const config = parseCoinBasketConfig({ kind: COIN_BASKET, ...body });
    // The rules leave nothing to choose: two at once would hold the same coins.
    if ((await baskets.open()).length > 0) {
      throw new InvalidCoinBasketError('A trial is already open: stop it first');
    }
    const id = this.#newId();
    if (!(await baskets.start(id, config))) {
      throw new InvalidCoinBasketError('Too many trials are open in the Lab: stop one first');
    }
    await stepper.step(id, 'start');
    return summaryOf(await this.#one(id), this.#now());
  }

  /** The worker closes the positions at the venue's prices, then the trial is over. */
  async stop(session: SessionContext, id: string): Promise<CoinBasketSummary> {
    await this.#operator(session);
    await this.#one(id);
    if (await this.#deps.baskets.stop(id)) await this.#deps.stepper?.step(id, 'stop');
    return summaryOf(await this.#one(id), this.#now());
  }

  async basket(session: SessionContext, id: string): Promise<CoinBasketResponse> {
    await this.#operator(session);
    const row = await this.#one(id);
    const { baskets } = this.#deps;
    const [curve, events] = await Promise.all([baskets.curve(id), baskets.log(id, RECENT_EVENTS)]);
    const { state } = basketOf(row);
    return {
      ...summaryOf(row, this.#now()),
      positions: [...state.account.positions].sort(inShownOrder).map(positionView),
      ranking: [...state.ranking],
      rankedOn: isoOrNull(state.rankedOn),
      estimatedHours: state.estimatedHours,
      curve: curveView(thinned(curve)),
      events: inOrder(eventViews(events)),
    };
  }

  async #one(id: string): Promise<FundingTrialRow> {
    const row = await this.#deps.baskets.one(id);
    if (row === undefined) throw new NotFoundError('Trial not found');
    return row;
  }

  async #operator(session: SessionContext): Promise<void> {
    if (!(await this.#deps.isOperator(session.userId))) throw new NotFoundError('Not found');
  }
}
