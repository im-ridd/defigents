import { isPositive } from './decimal-text.ts';
import { stepOutcome, type ExitFrame, type ExitKind, type StepDraft } from './exit-draft.ts';
import { weigh, type RiskReward } from './position.ts';
import type { TicketDraft } from './trade.ts';

/**
 * What a new order would give (Agents 3-10b): the PnL of each take profit and stop from the
 * price it starts at, reward over risk, where it would be liquidated, and the largest order the free
 * margin allows. Estimates shown before the passkey: fees and funding are left out.
 */

export interface TicketOutcome {
  /** With their gain or loss in USDC, always known here. */
  takeProfits: PricedOutcome[];
  stops: PricedOutcome[];
  /** What the stops lose against what the take profits gain; null without either. */
  riskReward: RiskReward | null;
  /** Where an isolated position at this leverage would be liquidated, about. */
  liquidation: number | null;
}

export interface PricedOutcome {
  price: number;
  /** The share of the position it closes, in percent. */
  percent: number;
  pnl: number;
}

function outcomes(steps: readonly StepDraft[], kind: ExitKind, frame: ExitFrame): PricedOutcome[] {
  return steps.flatMap((step) => {
    const { price, percent, pnl } = stepOutcome(step, kind, frame) ?? { price: 0, percent: 0, pnl: null };
    return pnl === null ? [] : [{ price, percent, pnl }];
  });
}

function together(steps: readonly PricedOutcome[]): { pnl: number | null; share: number } {
  if (steps.length === 0) return { pnl: null, share: 0 };
  return {
    pnl: steps.reduce((sum, step) => sum + step.pnl, 0),
    share: steps.reduce((sum, step) => sum + step.percent, 0),
  };
}

/**
 * Hyperliquid's liquidation price of an isolated position: the maintenance margin is half the
 * initial margin at the market's highest leverage.
 */
export function liquidationPrice(long: boolean, entry: number, leverage: number, maxLeverage: number): number | null {
  if (!isPositive(entry) || leverage < 1 || maxLeverage < 1) return null;
  const price = rawLiquidation(long, entry, leverage, maxLeverage);
  return isPositive(price) ? price : null;
}

/** The same before it is a price: at zero or below for a long that is never liquidated. */
export function rawLiquidation(long: boolean, entry: number, leverage: number, maxLeverage: number): number {
  const side = long ? 1 : -1;
  const maintenance = 1 / (2 * maxLeverage);
  return entry - (side * entry * (1 / leverage - maintenance)) / (1 - maintenance * side);
}

export function ticketOutcome(
  draft: Pick<TicketDraft, 'exits' | 'leverage'>,
  frame: ExitFrame,
  maxLeverage: number,
): TicketOutcome | null {
  if (frame.size === null) return null;
  const takeProfits = outcomes(draft.exits.takeProfits, 'take-profit', frame);
  const stops = outcomes(draft.exits.stopLosses, 'stop', frame);
  return {
    takeProfits,
    stops,
    riskReward: weigh(together(stops), together(takeProfits)),
    liquidation: liquidationPrice(frame.long, frame.from, draft.leverage, maxLeverage),
  };
}

/** Headroom kept off the free margin for fees and the price moving before the fill. */
const HEADROOM = 0.99;

/**
 * The largest order value, in USDC with cents cut, that the free margin and the platform's cap
 * allow. The cap counts the price at its worst, `slippageBps` above the one the value is read at.
 */
export function maxTicketValue(free: string, leverage: number, cap: string, slippageBps = 0): string | null {
  const capped = Number(cap) / (1 + slippageBps / 10_000);
  const value = Math.min(Number(free) * Math.max(leverage, 1) * HEADROOM, capped);
  if (!isPositive(value)) return null;
  return centsCut(value);
}

/** A share (whole percent) of the largest order, cents cut. */
export function shareOfValue(value: string, percent: number): string {
  return centsCut((Number(value) * percent) / 100);
}

function centsCut(value: number): string {
  return (Math.floor(Number((value * 100).toPrecision(12))) / 100).toFixed(2);
}
