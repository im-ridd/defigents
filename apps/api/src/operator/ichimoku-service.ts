import type {
  IchimokuCoinView,
  IchimokuResponse,
  IchimokuSummary,
  OperatorIchimokuResponse,
  StartIchimokuBody,
} from '@defigents/api-contract';
import type { FundingTrialRow } from '@defigents/db';
import {
  firstNightOf,
  ICHIMOKU,
  ICHIMOKU_CAPITAL,
  IchimokuTrial,
  InvalidIchimokuTrialError,
  newIchimokuTrial,
  parseIchimokuConfig,
  safetyStopOf,
  type CoinView,
  type IchimokuConfig,
  type IchimokuState,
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

/** The simulated Ichimoku on many coins on the operator page (Agents 10, ADR 0059). */

export type IchimokuTrials = HeldCoinsTrials<IchimokuConfig>;

export interface IchimokuServiceDeps extends TrialDeskDeps {
  readonly trials: IchimokuTrials;
}

/** A trial read back: the state is the worker's own, saved as it was. */
function trialOf(row: FundingTrialRow): { config: IchimokuConfig; state: IchimokuState; trial: IchimokuTrial } {
  const config = parseIchimokuConfig(row.config);
  const state = (row.state as IchimokuState | null) ?? newIchimokuTrial(config, row.createdAt.getTime());
  return { config, state, trial: new IchimokuTrial(state, config) };
}

function summaryOf(row: FundingTrialRow, now: Date): IchimokuSummary {
  const { config, state, trial } = trialOf(row);
  return {
    ...heldSummary(row, config.capital, trial, state),
    nextReviewAt: row.status === 'running' ? isoOf(trial.nextReview(now.getTime())) : null,
    crowdedOut: state.crowdedOut,
  };
}

/** The ones that meet more conditions first, and among those that meet them all the newest; then by volume. */
const byConditions = (a: CoinView, b: CoinView): number =>
  a.missing.length - b.missing.length || a.since - b.since || b.volume - a.volume;

function coinViews({ coins, account }: IchimokuState): IchimokuCoinView[] {
  const held = new Set(account.positions.map((p) => p.coin));
  return coins
    .filter((c) => c.listed)
    .toSorted(byConditions)
    .map(({ coin, side, missing, since, close, kijun }) => ({
      coin,
      side,
      missing: [...missing],
      since,
      close,
      kijun,
      held: held.has(coin),
    }));
}

export class IchimokuService {
  readonly #desk: TrialDesk<IchimokuConfig>;

  constructor({ trials, ...deps }: IchimokuServiceDeps) {
    this.#desk = new TrialDesk(trials, deps, (message) => new InvalidIchimokuTrialError(message));
  }

  async overview(session: SessionContext): Promise<OperatorIchimokuResponse> {
    const rows = await this.#desk.recent(session);
    const now = this.#desk.now();
    return {
      available: this.#desk.available,
      capital: ICHIMOKU_CAPITAL,
      firstReviewAt: isoOf(firstNightOf(now.getTime())),
      trials: rows.map((row) => summaryOf(row, now)),
    };
  }

  async start(session: SessionContext, body: StartIchimokuBody): Promise<IchimokuSummary> {
    const row = await this.#desk.start(session, () => parseIchimokuConfig({ kind: ICHIMOKU, ...body }));
    return summaryOf(row, this.#desk.now());
  }

  async stop(session: SessionContext, id: string): Promise<IchimokuSummary> {
    return summaryOf(await this.#desk.stop(session, id), this.#desk.now());
  }

  async trial(session: SessionContext, id: string): Promise<IchimokuResponse> {
    const { row, curve, events } = await this.#desk.page(session, id);
    const { state } = trialOf(row);
    const lines = new Map(state.coins.map((c) => [c.coin, c.kijun]));
    return {
      ...summaryOf(row, this.#desk.now()),
      positions: positionViews(state, safetyStopOf).map((p) => ({ ...p, kijun: lines.get(p.coin) ?? null })),
      coins: coinViews(state),
      lookedOn: isoOrNull(state.reviewed),
      estimatedHours: state.estimatedHours,
      curve,
      events,
    };
  }
}
