import type { TicketDraft } from './trade.ts';

/**
 * What a new order would give (Agents 3-10b): the PnL of each take profit and of the stop from the
 * price it starts at, reward over risk, where it would be liquidated, and the largest order the free
 * margin allows. Estimates shown before the passkey: fees and funding are left out.
 */

export interface ExitOutcome {
  price: number;
  /** The share of the position it closes, in percent. */
  percent: number;
  pnl: number;
}

export interface TicketOutcome {
  takeProfits: ExitOutcome[];
  stop: ExitOutcome | null;
  /** What the take profits gain for each dollar the stop loses; null without both. */
  rewardRisk: number | null;
  /** Where an isolated position at this leverage would be liquidated, about. */
  liquidation: number | null;
}

function finitePositive(value: number): boolean {
  return Number.isFinite(value) && value > 0;
}

/** The take profits typed: one closes everything, more close their shares. */
function steps(draft: TicketDraft): { price: number; percent: number }[] {
  const filled = draft.exits.takeProfits.filter((step) => step.price.trim() !== '');
  return filled
    .map((step) => ({
      price: Number(step.price),
      percent: filled.length === 1 ? 100 : Number(step.percent),
    }))
    .filter((step) => finitePositive(step.price) && finitePositive(step.percent));
}

/**
 * Hyperliquid's liquidation price of an isolated position: the maintenance margin is half the
 * initial margin at the market's highest leverage.
 */
export function liquidationPrice(long: boolean, entry: number, leverage: number, maxLeverage: number): number | null {
  if (!finitePositive(entry) || leverage < 1 || maxLeverage < 1) return null;
  const side = long ? 1 : -1;
  const maintenance = 1 / (2 * maxLeverage);
  const price = entry - (side * entry * (1 / leverage - maintenance)) / (1 - maintenance * side);
  return finitePositive(price) ? price : null;
}

export function ticketOutcome(draft: TicketDraft, entry: number, maxLeverage: number): TicketOutcome | null {
  const size = Number(draft.size);
  if (!finitePositive(size) || !finitePositive(entry)) return null;
  const long = draft.side === 'buy';
  const gain = (price: number, percent: number): number =>
    (long ? price - entry : entry - price) * size * (percent / 100);
  const takeProfits = steps(draft).map((step) => ({ ...step, pnl: gain(step.price, step.percent) }));
  const stopPrice = Number(draft.exits.stopLoss.trim());
  const stop =
    draft.exits.stopLoss.trim() !== '' && finitePositive(stopPrice)
      ? { price: stopPrice, percent: 100, pnl: gain(stopPrice, 100) }
      : null;
  const reward = takeProfits.reduce((sum, step) => sum + step.pnl, 0);
  const risk = stop === null ? 0 : -stop.pnl;
  return {
    takeProfits,
    stop,
    rewardRisk: takeProfits.length > 0 && reward > 0 && risk > 0 ? reward / risk : null,
    liquidation: liquidationPrice(long, entry, draft.leverage, maxLeverage),
  };
}

/** Headroom kept off the free margin for fees and the price moving before the fill. */
const HEADROOM = 0.99;

/** The largest order value, in USDC with cents cut, that the free margin and the platform's cap allow. */
export function maxTicketValue(free: string, leverage: number, cap: string): string | null {
  const value = Math.min(Number(free) * Math.max(leverage, 1) * HEADROOM, Number(cap));
  if (!finitePositive(value)) return null;
  return (Math.floor(value * 100) / 100).toFixed(2);
}
