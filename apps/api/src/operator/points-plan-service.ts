import { randomUUID } from 'node:crypto';
import type {
  OperatorPointsPlansResponse,
  PointsPlanLook,
  PointsPlanResponse,
  PointsPlanSummary,
  StartPointsPlanBody,
} from '@defigents/api-contract';
import {
  addDecimals,
  decimalFromNumber,
  multiplyDecimals,
  roundDecimal,
  subtractDecimals,
  sumDecimals,
} from '@defigents/core';
import type { FundingEquityRow, FundingEventRow, FundingTrialRow } from '@defigents/db';
import {
  CAMPAIGN_VENUES,
  checkPlanPeriod,
  FUNDING_RULES,
  FUNDING_VENUE_TERMS,
  InvalidPointsPlanError,
  OPPOSITE_VENUES,
  parsePointsPlanConfig,
  PLAN_MONEY,
  PLAN_RULES,
  planCapital,
  planLeg,
  planVenues,
  POINTS_PLAN,
  PointsPlan,
  pointsPlanState,
  type FundingVenue,
  type PlanLook,
  type PointsPlanConfig,
  type PointsPlanState,
  type SavedPointsPlan,
} from '@defigents/strategies';
import type { SessionContext } from '../auth/session.ts';
import { NotFoundError } from '../errors.ts';
import type { FundingStepper } from './funding-trial-service.ts';
import { accountViews, curveView, eachAccount, eventViews, positionView, rowView } from './funding-views.ts';

/**
 * The simulated points plans on the operator page (Agents 6, ADR 0047): like the funding trials, the API
 * records a start or a stop and the worker does the rest. Only the platform's own account sees them.
 */

const RECENT_PLANS = 20;
const RECENT_EVENTS = 60;

export interface PointsPlans {
  recent(limit: number): Promise<FundingTrialRow[]>;
  /** The ones going on, or closing. */
  open(): Promise<FundingTrialRow[]>;
  one(id: string): Promise<FundingTrialRow | undefined>;
  curve(id: string): Promise<FundingEquityRow[]>;
  log(id: string, limit: number): Promise<FundingEventRow[]>;
  /** False when too many trials and plans are open. */
  start(id: string, config: PointsPlanConfig): Promise<boolean>;
  /** False when it was not running. */
  stop(id: string): Promise<boolean>;
}

export interface PointsPlanServiceDeps {
  readonly plans: PointsPlans;
  /** Undefined where the API has no queue to the worker (development without Valkey). */
  readonly stepper: FundingStepper | undefined;
  readonly isOperator: (userId: string) => Promise<boolean>;
  readonly newId?: () => string;
  readonly now?: () => Date;
}

/** A plan read back: the state is the worker's own, saved as it was. */
function planOf(row: FundingTrialRow): { config: PointsPlanConfig; state: PointsPlanState; plan: PointsPlan } {
  const config = parsePointsPlanConfig(row.config);
  const state = pointsPlanState(row.state as SavedPointsPlan | null, config, row.createdAt.getTime());
  return { config, state, plan: new PointsPlan(state, config) };
}

function summaryOf(row: FundingTrialRow): PointsPlanSummary {
  const { config, state, plan } = planOf(row);
  const { opposites, volume, everyDays, until, maxCost } = config;
  const { nextRoundAt, volumes, ...progress } = plan.progress();
  // One the operator stopped has no other round, whatever its days say.
  const goesOn = row.status === 'running' && nextRoundAt !== null;
  return {
    ...rowView(row),
    campaigns: volumes.map((v) => ({ venue: v.venue, done: v.volume })),
    opposites: [...opposites],
    volume,
    everyDays,
    until,
    maxCost,
    ending: state.ending,
    capital: planCapital(config),
    equity: plan.book.equity(),
    result: plan.result(),
    ...progress,
    nextRoundAt: goesOn ? new Date(nextRoundAt).toISOString() : null,
    past: state.past,
    open: state.book.positions.length,
  };
}

/** The costs are shares of a leg: shown in USDC. */
function lookView({ at, allowed, pairs }: PlanLook, config: PointsPlanConfig): PointsPlanLook {
  const usdc = (share: number) => roundDecimal(multiplyDecimals(planLeg(config), decimalFromNumber(share)), 2);
  // A pair between two campaigns makes volume for both, and can cost twice as much.
  const legsFor = (pair: PlanLook['pairs'][number]) =>
    config.campaigns.filter((c) => c === pair.short || c === pair.long).length;
  return {
    at: new Date(at).toISOString(),
    allowed: usdc(allowed),
    pairs: pairs.map((pair) => ({
      ...pair,
      cost: pair.cost === null ? null : usdc(pair.cost),
      fits: pair.cost !== null && pair.cost <= allowed * legsFor(pair),
      chosen: pair.chosen === true,
    })),
  };
}

/** What makes the cost of a plan: the prices are what is left once the rest is known. */
function costOf(plan: PointsPlan, { book }: PointsPlanState): PointsPlanResponse['cost'] {
  const result = plan.result();
  const fees = sumDecimals(eachAccount(book.accounts, 'fees'));
  const funding = sumDecimals(eachAccount(book.accounts, 'funding'));
  const transfers = book.transfers.cost;
  const prices = subtractDecimals(sumDecimals([result, fees, transfers]), funding);
  return { fees, transfers, closing: addDecimals(plan.spent(), result), funding, prices };
}

/** The venues it used: what it trades on the ones without a campaign makes no points, whatever they give. */
function accountsOf({ book }: PointsPlan, state: PointsPlanState, { campaigns }: PointsPlanConfig) {
  const views = accountViews(book, state.book.accounts, (venue) => campaigns.some((c) => c === venue));
  return views.filter(({ equity, volume }) => Number(equity) !== 0 || Number(volume) !== 0);
}

const choice = (id: FundingVenue) => ({ id, takerFee: FUNDING_VENUE_TERMS[id].takerFee });

export class PointsPlanService {
  readonly #deps: PointsPlanServiceDeps;
  readonly #newId: () => string;

  constructor(deps: PointsPlanServiceDeps) {
    this.#deps = deps;
    this.#newId = deps.newId ?? randomUUID;
  }

  async overview(session: SessionContext): Promise<OperatorPointsPlansResponse> {
    await this.#operator(session);
    const rows = await this.#deps.plans.recent(RECENT_PLANS);
    return {
      available: this.#deps.stepper !== undefined,
      campaigns: CAMPAIGN_VENUES.map(choice),
      opposites: OPPOSITE_VENUES.map(choice),
      volume: PLAN_RULES.volume,
      everyDays: PLAN_RULES.everyDays,
      shortestHold: PLAN_RULES.shortestHold,
      leverage: FUNDING_RULES.leverage,
      money: PLAN_MONEY,
      plans: rows.map(summaryOf),
    };
  }

  async start(session: SessionContext, body: StartPointsPlanBody): Promise<PointsPlanSummary> {
    await this.#operator(session);
    const { stepper, plans, now } = this.#deps;
    if (stepper === undefined) throw new InvalidPointsPlanError('Plans need the worker, which is not reachable');
    const config = parsePointsPlanConfig({ kind: POINTS_PLAN, ...body });
    checkPlanPeriod(config, (now?.() ?? new Date()).getTime());
    // Two plans on one campaign would be the same volume twice, under the maximum cost of neither.
    const taken = new Set((await plans.open()).flatMap((row) => planVenues(row.config).campaigns));
    const twice = config.campaigns.find((campaign) => taken.has(campaign));
    if (twice !== undefined) {
      const { name } = FUNDING_VENUE_TERMS[twice];
      throw new InvalidPointsPlanError(`A plan is already open for ${name}: stop it first`);
    }
    const id = this.#newId();
    if (!(await plans.start(id, config))) {
      throw new InvalidPointsPlanError('Too many trials and plans are open: stop one first');
    }
    await stepper.step(id, 'start');
    return summaryOf(await this.#one(id));
  }

  /** The worker closes the pairs at the venues' prices, then the plan is over. */
  async stop(session: SessionContext, id: string): Promise<PointsPlanSummary> {
    await this.#operator(session);
    await this.#one(id);
    if (await this.#deps.plans.stop(id)) await this.#deps.stepper?.step(id, 'stop');
    return summaryOf(await this.#one(id));
  }

  async plan(session: SessionContext, id: string): Promise<PointsPlanResponse> {
    await this.#operator(session);
    const row = await this.#one(id);
    const { plans } = this.#deps;
    const [curve, events] = await Promise.all([plans.curve(id), plans.log(id, RECENT_EVENTS)]);
    const { config, state, plan } = planOf(row);
    return {
      ...summaryOf(row),
      leg: planLeg(config),
      leverage: FUNDING_RULES.leverage,
      aside: plan.book.aside,
      cost: costOf(plan, state),
      positions: plan.book.positions.map((p) => positionView(plan.book, p)),
      accounts: accountsOf(plan, state, config),
      look: state.look === null ? null : lookView(state.look, config),
      curve: curveView(curve),
      events: eventViews(events),
    };
  }

  async #one(id: string): Promise<FundingTrialRow> {
    const row = await this.#deps.plans.one(id);
    if (row === undefined) throw new NotFoundError('Plan not found');
    return row;
  }

  async #operator(session: SessionContext): Promise<void> {
    if (!(await this.#deps.isOperator(session.userId))) throw new NotFoundError('Not found');
  }
}
