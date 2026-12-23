import { randomUUID } from 'node:crypto';
import type {
  FundingAccountView,
  FundingPositionView,
  FundingTrialResponse,
  FundingTrialSummary,
  OperatorFundingOrdersResponse,
  OperatorFundingTrialsResponse,
  StartFundingTrialBody,
} from '@defigents/api-contract';
import { fundingTrialEvent, fundingTrialStatus } from '@defigents/api-contract';
import { decimal, multiplyDecimals, roundDecimal, sumDecimals } from '@defigents/core';
import type { FundingEquityRow, FundingEventRow, FundingTrialRow } from '@defigents/db';
import { fundingStepJobId, HISTORY_JOB } from '@defigents/jobs';
import {
  FUNDING_CAPITAL,
  FUNDING_VENUE_TERMS,
  FUNDING_VENUES,
  FundingTrial,
  InvalidFundingTrialError,
  LIMIT_RULES,
  limitSummary,
  newFundingTrial,
  parseFundingTrialConfig,
  priceGap,
  type FundingBook,
  type FundingLeg,
  type FundingPosition,
  type FundingTrialConfig,
  type FundingTrialState,
  type LimitProbe,
} from '@defigents/strategies';
import type { SessionContext } from '../auth/session.ts';
import { NotFoundError } from '../errors.ts';
import type { JobQueue } from './backtest-service.ts';

/**
 * The simulated funding bots on the operator page (Agents 5-1, ADR 0045): the API records a start or
 * a stop and the worker does the rest, every hour and at once after either. Only the platform's own
 * account sees any of it.
 */

const RECENT_TRIALS = 20;
const RECENT_EVENTS = 60;
/** Days of simulated limit orders put together. */
const ORDER_DAYS = 30;
const DAY_MS = 86_400_000;

/** Has the worker step the trials now. */
export interface FundingStepper {
  step(trialId: string, after: 'start' | 'stop'): Promise<void>;
}

export class QueueFundingStepper implements FundingStepper {
  readonly #queue: JobQueue;

  constructor(queue: JobQueue) {
    this.#queue = queue;
  }

  async step(trialId: string, after: 'start' | 'stop'): Promise<void> {
    await this.#queue.add(
      HISTORY_JOB.stepFundingTrials,
      {},
      { jobId: fundingStepJobId(trialId, after), removeOnComplete: true, removeOnFail: true },
    );
  }
}

export interface FundingTrials {
  recent(limit: number): Promise<FundingTrialRow[]>;
  one(id: string): Promise<FundingTrialRow | undefined>;
  curve(id: string): Promise<FundingEquityRow[]>;
  log(id: string, limit: number): Promise<FundingEventRow[]>;
  /** False when too many are open. */
  start(id: string, config: FundingTrialConfig): Promise<boolean>;
  /** False when it was not running. */
  stop(id: string): Promise<boolean>;
  /** The simulated limit orders posted since then that are over; a null outcome could not be known. */
  orders(since: Date): Promise<{ posted: unknown; outcome: unknown }[]>;
}

export interface FundingTrialServiceDeps {
  readonly trials: FundingTrials;
  /** Undefined where the API has no queue to the worker (development without Valkey). */
  readonly stepper: FundingStepper | undefined;
  readonly isOperator: (userId: string) => Promise<boolean>;
  readonly newId?: () => string;
  readonly now?: () => Date;
}

/** A trial read back: the state is the worker's own, saved as it was. */
function trialOf(row: FundingTrialRow): { config: FundingTrialConfig; state: FundingTrialState; trial: FundingTrial } {
  const config = parseFundingTrialConfig(row.config);
  const state = (row.state as FundingTrialState | null) ?? newFundingTrial(config, row.createdAt.getTime());
  return { config, state, trial: new FundingTrial(state, config) };
}

function summaryOf(row: FundingTrialRow): FundingTrialSummary {
  const { config, state, trial } = trialOf(row);
  const accounts = Object.values(state.book.accounts);
  const withPoints = FUNDING_VENUES.filter((v) => FUNDING_VENUE_TERMS[v].points);
  return {
    id: row.id,
    ...config,
    status: fundingTrialStatus.parse(row.status),
    createdAt: row.createdAt.toISOString(),
    steppedAt: row.steppedAt?.toISOString() ?? null,
    stoppedAt: row.stoppedAt?.toISOString() ?? null,
    equity: trial.book.equity(),
    result: trial.result(),
    funding: sumDecimals(accounts.map((a) => a.funding)),
    fees: sumDecimals(accounts.map((a) => a.fees)),
    transferCosts: state.book.transfers.cost,
    pointsVolume: sumDecimals([decimal('0'), ...withPoints.flatMap((v) => state.book.accounts[v]?.volume ?? [])]),
    open: state.book.positions.length,
    closed: state.book.closed.count,
  };
}

const legView = ({ venue, entry, mark, funding }: FundingLeg) => ({ venue, entry, mark, funding });

function positionView(book: FundingBook, position: FundingPosition): FundingPositionView {
  const { id, coin, size, openedAt, spread, short, long } = position;
  return {
    id,
    coin,
    size,
    value: roundDecimal(multiplyDecimals(size, short.mark), 2),
    openedAt: new Date(openedAt).toISOString(),
    spread,
    gap: priceGap(short.mark, long.mark),
    short: legView(short),
    long: legView(long),
    ...book.resultOf(position),
  };
}

function accountViews(state: FundingTrialState, book: FundingBook): FundingAccountView[] {
  return book.venues.flatMap((venue) => {
    const account = state.book.accounts[venue];
    if (account === undefined) return [];
    const { volume, positionHours, fees, funding } = account;
    const view = {
      venue,
      points: FUNDING_VENUE_TERMS[venue].points,
      equity: book.equityOn(venue),
      margin: book.marginOn(venue) ?? null,
      volume,
      positionHours,
      fees,
      funding,
    };
    return [view];
  });
}

export class FundingTrialService {
  readonly #deps: FundingTrialServiceDeps;
  readonly #newId: () => string;

  constructor(deps: FundingTrialServiceDeps) {
    this.#deps = deps;
    this.#newId = deps.newId ?? randomUUID;
  }

  async overview(session: SessionContext): Promise<OperatorFundingTrialsResponse> {
    await this.#operator(session);
    const rows = await this.#deps.trials.recent(RECENT_TRIALS);
    return {
      available: this.#deps.stepper !== undefined,
      venues: FUNDING_VENUES.map((id) => ({ id, points: FUNDING_VENUE_TERMS[id].points })),
      capital: FUNDING_CAPITAL,
      trials: rows.map(summaryOf),
    };
  }

  /** Limit orders against market orders on the trials' pairs (Agents 5-2). */
  async orders(session: SessionContext): Promise<OperatorFundingOrdersResponse> {
    await this.#operator(session);
    const now = this.#deps.now?.() ?? new Date();
    const rows = await this.#deps.trials.orders(new Date(now.getTime() - ORDER_DAYS * DAY_MS));
    // Written only by the worker, in this shape.
    const known = rows.filter((r) => r.outcome !== null) as unknown as LimitProbe[];
    const summary = limitSummary(known);
    return {
      days: ORDER_DAYS,
      ...LIMIT_RULES,
      unknown: rows.length - known.length,
      summary: summary === null ? null : { ...summary, venues: [...summary.venues] },
    };
  }

  async start(session: SessionContext, body: StartFundingTrialBody): Promise<FundingTrialSummary> {
    await this.#operator(session);
    const { stepper, trials } = this.#deps;
    if (stepper === undefined) throw new InvalidFundingTrialError('Trials need the worker, which is not reachable');
    const id = this.#newId();
    if (!(await trials.start(id, parseFundingTrialConfig(body)))) {
      throw new InvalidFundingTrialError('Too many trials are open: stop one first');
    }
    await stepper.step(id, 'start');
    return summaryOf(await this.#one(id));
  }

  /** The worker closes the pairs at the venues' prices, then the trial is over. */
  async stop(session: SessionContext, id: string): Promise<FundingTrialSummary> {
    await this.#operator(session);
    await this.#one(id);
    if (await this.#deps.trials.stop(id)) await this.#deps.stepper?.step(id, 'stop');
    return summaryOf(await this.#one(id));
  }

  async trial(session: SessionContext, id: string): Promise<FundingTrialResponse> {
    await this.#operator(session);
    const row = await this.#one(id);
    const { trials } = this.#deps;
    const [curve, events] = await Promise.all([trials.curve(id), trials.log(id, RECENT_EVENTS)]);
    const { state, trial } = trialOf(row);
    return {
      ...summaryOf(row),
      positions: trial.book.positions.map((p) => positionView(trial.book, p)),
      accounts: accountViews(state, trial.book),
      candidates: state.candidates,
      curve: curve.map((p) => ({ at: p.at.toISOString(), equity: p.equity })),
      events: events.map((e) => fundingTrialEvent.parse({ ...e, at: e.at.toISOString() })),
    };
  }

  async #one(id: string): Promise<FundingTrialRow> {
    const row = await this.#deps.trials.one(id);
    if (row === undefined) throw new NotFoundError('Trial not found');
    return row;
  }

  async #operator(session: SessionContext): Promise<void> {
    if (!(await this.#deps.isOperator(session.userId))) throw new NotFoundError('Not found');
  }
}
