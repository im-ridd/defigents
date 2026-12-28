/** The order a person prepares. Alone in its file, without imports: the web page uses it too. */

export type Side = 'long' | 'short';

/** What the person decides. Prices are in the same unit as the candles. */
export interface Plan {
  readonly side: Side;
  /** Null buys or sells at market; a price waits for the market to come to it. */
  readonly limit: number | null;
  readonly stop: number;
  readonly target: number;
}

/** 1 for a long, -1 for a short. */
export function sign(side: Side): 1 | -1 {
  return side === 'long' ? 1 : -1;
}

/** Why a plan cannot be placed at this price, in words for the person; null when it can. */
export function planProblem(plan: Plan, price: number): string | null {
  const way = sign(plan.side);
  const entry = plan.limit ?? price;
  if (![entry, plan.stop, plan.target].every((x) => Number.isFinite(x) && x > 0))
    return 'Prices must be positive numbers.';
  if (plan.limit !== null && (plan.limit - price) * way >= 0)
    return 'A limit order must wait on the better side of the price.';
  if ((entry - plan.stop) * way <= 0) return 'The stop must be on the losing side of the entry.';
  if ((plan.target - entry) * way <= 0) return 'The target must be on the winning side of the entry.';
  if (Math.abs(entry - plan.stop) / entry < 0.0005) return 'The stop is too close: at least 0.05% away.';
  return null;
}
