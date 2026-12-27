import { randomUUID } from 'node:crypto';
import type { FundingTrialEvent, HeldCoinsSummary, HeldPositionView } from '@defigents/api-contract';
import { compareDecimals, roundDecimal, type DecimalString } from '@defigents/core';
import type { FundingEquityRow, FundingEventRow, FundingTrialRow } from '@defigents/db';
import {
  resultOfPosition,
  valueOfPosition,
  type BasketPosition,
  type BasketSide,
  type HeldCoins,
  type HeldCoinsState,
} from '@defigents/strategies';
import type { SessionContext } from '../auth/session.ts';
import { NotFoundError } from '../errors.ts';
import type { FundingStepper } from './funding-trial-service.ts';
import { curveView, eventViews, rowView } from './funding-views.ts';

/**
 * The simulated trials that hold many coins, whatever chose them (ADR 0048, 0059): the API records a start
 * or a stop and the worker does the rest. Only the platform's own account sees them, one open at a time.
 */

const RECENT_TRIALS = 20;
/** A review can write some thirty of them. */
const RECENT_EVENTS = 120;
/** Points of the curve: half a year has one an hour, many more than a chart can show. */
const MOST_POINTS = 500;
/** How the events of one step are told: what was decided, then the orders. */
const EVENT_ORDER: readonly FundingTrialEvent['kind'][] = ['stopped', 'reviewed', 'closed', 'opened'];

export interface HeldCoinsTrials<Config> {
  recent(limit: number): Promise<FundingTrialRow[]>;
  /** The ones going on, or closing. */
  open(): Promise<FundingTrialRow[]>;
  one(id: string): Promise<FundingTrialRow | undefined>;
  curve(id: string): Promise<FundingEquityRow[]>;
  log(id: string, limit: number): Promise<FundingEventRow[]>;
  /** False when too many trials are open. */
  start(id: string, config: Config): Promise<boolean>;
  /** False when it was not running. */
  stop(id: string): Promise<boolean>;
}

export interface TrialDeskDeps {
  /** Undefined where the API has no queue to the worker (development without Valkey). */
  readonly stepper: FundingStepper | undefined;
  readonly isOperator: (userId: string) => Promise<boolean>;
  readonly newId?: () => string;
  readonly now?: () => Date;
}

export const isoOf = (at: number): string => new Date(at).toISOString();
export const isoOrNull = (at: number | null): string | null => (at === null ? null : isoOf(at));

/** What the summary of one says, whatever its rules. */
export function heldSummary(
  row: FundingTrialRow,
  capital: DecimalString,
  held: HeldCoins,
  state: HeldCoinsState & { readonly tradingSince: number | null },
): HeldCoinsSummary {
  const { funding, fees, crossing, traded, positions } = state.account;
  const on = (side: BasketSide): number => positions.filter((p) => p.side === side).length;
  return {
    ...rowView(row),
    capital,
    equity: held.account.equity(),
    result: held.result(),
    tradingSince: isoOrNull(state.tradingSince),
    funding,
    fees,
    crossing,
    traded,
    stops: state.stops,
    long: on('long'),
    short: on('short'),
    fall: held.fall(),
    deepest: state.deepest,
  };
}

function positionView(position: BasketPosition, stop: DecimalString): HeldPositionView {
  const { coin, side, size, entry, mark, openedAt } = position;
  return {
    coin,
    side,
    size,
    value: roundDecimal(valueOfPosition(position), 2),
    entry,
    mark,
    stop,
    openedAt: isoOf(openedAt),
    ...resultOfPosition(position),
  };
}

/** The longs first, then the ones with more money in. */
const inShownOrder = (a: BasketPosition, b: BasketPosition): number =>
  a.side.localeCompare(b.side) ||
  compareDecimals(valueOfPosition(b), valueOfPosition(a)) ||
  a.coin.localeCompare(b.coin);

export const positionViews = (
  { account }: HeldCoinsState,
  stopOf: (position: BasketPosition) => DecimalString,
): HeldPositionView[] => [...account.positions].sort(inShownOrder).map((p) => positionView(p, stopOf(p)));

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

/** Starts, stops and reads the trials of a kind, for the operator only; `refuse` makes the error of that kind. */
export class TrialDesk<Config> {
  readonly #trials: HeldCoinsTrials<Config>;
  readonly #deps: TrialDeskDeps;
  readonly #refuse: (message: string) => Error;
  readonly #newId: () => string;
  readonly now: () => Date;

  constructor(trials: HeldCoinsTrials<Config>, deps: TrialDeskDeps, refuse: (message: string) => Error) {
    this.#trials = trials;
    this.#deps = deps;
    this.#refuse = refuse;
    this.#newId = deps.newId ?? randomUUID;
    this.now = deps.now ?? (() => new Date());
  }

  get available(): boolean {
    return this.#deps.stepper !== undefined;
  }

  async recent(session: SessionContext): Promise<FundingTrialRow[]> {
    await this.#operator(session);
    return this.#trials.recent(RECENT_TRIALS);
  }

  /** `configure` checks what was chosen, once it is known who asks. */
  async start(session: SessionContext, configure: () => Config): Promise<FundingTrialRow> {
    await this.#operator(session);
    const { stepper } = this.#deps;
    if (stepper === undefined) throw this.#refuse('Trials need the worker, which is not reachable');
    const config = configure();
    // The rules leave nothing to choose: two at once would hold the same coins.
    if ((await this.#trials.open()).length > 0) throw this.#refuse('A trial is already open: stop it first');
    const id = this.#newId();
    if (!(await this.#trials.start(id, config))) {
      throw this.#refuse('Too many trials are open in the Lab: stop one first');
    }
    await stepper.step(id, 'start');
    return this.#one(id);
  }

  /** The worker closes the positions at the venue's prices, then the trial is over. */
  async stop(session: SessionContext, id: string): Promise<FundingTrialRow> {
    await this.#operator(session);
    await this.#one(id);
    if (await this.#trials.stop(id)) await this.#deps.stepper?.step(id, 'stop');
    return this.#one(id);
  }

  async page(
    session: SessionContext,
    id: string,
  ): Promise<{ row: FundingTrialRow; curve: ReturnType<typeof curveView>; events: FundingTrialEvent[] }> {
    await this.#operator(session);
    const row = await this.#one(id);
    const [curve, events] = await Promise.all([this.#trials.curve(id), this.#trials.log(id, RECENT_EVENTS)]);
    return { row, curve: curveView(thinned(curve)), events: inOrder(eventViews(events)) };
  }

  async #one(id: string): Promise<FundingTrialRow> {
    const row = await this.#trials.one(id);
    if (row === undefined) throw new NotFoundError('Trial not found');
    return row;
  }

  async #operator(session: SessionContext): Promise<void> {
    if (!(await this.#deps.isOperator(session.userId))) throw new NotFoundError('Not found');
  }
}
