import { randomUUID } from 'node:crypto';
import {
  DEFAULT_GUARD_OPTIONS,
  guardStep,
  newOrder,
  type GuardOptions,
  type GuardStep,
  type VenuePositionRecord,
} from '@defigents/core';
import { scopeOf, tradingAccount, type TraderDeps } from './deps.ts';
import type { GuardView, LiquidationNotice, WalletRef } from './store.ts';

/**
 * The liquidation guard of one wallet (Agents 3-7b, ADR 0042): on by default, it warns when a
 * position comes within the alert distance of its liquidation price and reduces it with a
 * reduce-only market order within the reduce distance, at most once every two minutes. It looks with
 * the streamed marks and the positions of the last reconciliation, and reads the account again
 * before it acts: a liquidation price may have moved since.
 */

/** How often the guard looks while the wallet holds positions... */
const LOOK_MS = 2000;
/** ...and while it holds none, or the guard is off. */
const IDLE_MS = 10_000;
/** A warning alone reads the account at most this often (each read costs venue weight). */
const WARN_READ_MS = 10_000;

interface Planned {
  readonly position: VenuePositionRecord;
  readonly step: GuardStep;
  readonly symbol: string;
}

export class LiquidationGuardian {
  readonly #deps: TraderDeps;
  readonly #ref: WalletRef;
  readonly #options: GuardOptions;
  #nextAt = Number.NEGATIVE_INFINITY;
  #readAt = Number.NEGATIVE_INFINITY;

  constructor(deps: TraderDeps, ref: WalletRef, options: GuardOptions = DEFAULT_GUARD_OPTIONS) {
    this.#deps = deps;
    this.#ref = ref;
    this.#options = options;
  }

  /** One look at the wallet's positions; true when it placed a reduction (a send follows). */
  async run(): Promise<boolean> {
    const now = this.#deps.now();
    if (now.getTime() < this.#nextAt) return false;
    const view = await this.#deps.store.guardView(this.#ref, scopeOf(this.#deps));
    if (!view.guard.enabled || view.flattening || view.positions.length === 0) {
      this.#nextAt = now.getTime() + IDLE_MS;
      return false;
    }
    this.#nextAt = now.getTime() + LOOK_MS;
    let plan = await this.#plan(view, view.positions, now);
    const acting = plan.some((p) => p.step.kind === 'reduce');
    const warning = plan.some((p) => p.step.kind === 'near');
    if (!acting && !(warning && now.getTime() - this.#readAt >= WARN_READ_MS)) return false;
    // Confirm on the account as the venue holds it now.
    const trader = await tradingAccount(this.#deps, this.#ref);
    if (!trader) return false;
    const account = await this.#deps.venue.account(trader.account);
    this.#readAt = now.getTime();
    plan = await this.#plan(view, account.positions, now);
    let reduced = false;
    for (const planned of plan) reduced = (await this.#act(planned, now)) || reduced;
    return reduced;
  }

  async #plan(view: GuardView, positions: readonly VenuePositionRecord[], now: Date): Promise<Planned[]> {
    const plan: Planned[] = [];
    // Where a position is closed whole, a reduction closes it all.
    const guard = this.#deps.info.wholePositions ? { ...view.guard, reducePercent: 100 } : view.guard;
    for (const position of positions) {
      const instrument = await this.#deps.instruments.get(position.market);
      if (!instrument) continue;
      const step = guardStep(
        guard,
        {
          now,
          instrument,
          mark: this.#deps.prices.mark(position.market),
          position,
          lastReduceAt: view.lastReduceAt.get(position.market) ?? null,
          reducing: view.reducing.has(position.market),
        },
        this.#options,
      );
      plan.push({ position, step, symbol: instrument.symbol });
    }
    return plan;
  }

  async #act({ position, step, symbol }: Planned, now: Date): Promise<boolean> {
    if (step.kind === 'clear') return false;
    const notice: LiquidationNotice = {
      venue: this.#deps.info.name,
      market: symbol,
      side: position.size.startsWith('-') ? 'short' : 'long',
      distance: (step.distanceBps / 100).toFixed(1),
      liquidationPrice: position.liquidationPrice ?? '',
      reduced: step.kind === 'reduce' ? step.intent.size : null,
    };
    if (step.kind === 'near') {
      await this.#deps.store.liquidationNear(this.#ref, notice);
      return false;
    }
    const order = newOrder(randomUUID(), step.intent, 'native', now);
    await this.#deps.store.guardReduce(
      this.#ref,
      scopeOf(this.#deps),
      { order, managedBy: null, origin: 'guard', triggeredAt: now },
      notice,
    );
    return true;
  }
}
