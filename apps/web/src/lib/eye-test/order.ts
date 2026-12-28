import type { EyeTestQuestion } from '@defigents/api-contract';
import { planProblem, sign, type Plan, type Side } from '@defigents/eye-test/plan';
import { signedPercent } from '../pnl.ts';
import type { PriceLine } from './draw.ts';

/** The order being prepared in the Eye test: pure, so that the page only shows it. */

export type OrderField = 'limit' | 'stop' | 'target';
type Market = Pick<EyeTestQuestion, 'price' | 'range' | 'costs'>;

const COLORS = { entry: '#f4f4f5', stop: '#fb7185', target: '#34d399', level: '#a78bfa' };

/** Stop and target one and a half hourly ranges away: only a first guess to move. */
export function firstPlan(side: Side, { price, range }: Market): Plan {
  const away = sign(side) * range * 1.5;
  return { side, limit: null, stop: price - away, target: price + away };
}

/** At market, or waiting half an hourly range away on the better side. */
export function withEntry(plan: Plan, waits: boolean, { price, range }: Market): Plan {
  return { ...plan, limit: waits ? price - sign(plan.side) * range * 0.5 : null };
}

export const isOrderField = (id: string): id is OrderField => ['limit', 'stop', 'target'].includes(id);

export function withPrice(plan: Plan, field: OrderField, price: number): Plan {
  return Number.isFinite(price) && price > 0 ? { ...plan, [field]: price } : plan;
}

/** One press of + or −: a tenth of an hourly range, never less than what the page shows. */
export function nudged(plan: Plan, field: OrderField, up: boolean, { price, range }: Market): Plan {
  const step = Math.max(Math.round(range * 10) / 100, 0.01);
  return withPrice(plan, field, Math.round(((plan[field] ?? price) + (up ? step : -step)) * 100) / 100);
}

/** A change of price, from a fraction: "+1.25%". */
export const change = (fraction: number): string => signedPercent(fraction * 100);

/** How far a price is: the stop and the target from the entry, a limit from the price now. */
export function distanceOf(plan: Plan, field: OrderField, { price }: Market): string {
  const from = field === 'limit' ? price : (plan.limit ?? price);
  return change((plan[field] ?? price) / from - 1);
}

export function planLines(plan: Plan | null, market: Market, movable: boolean): PriceLine[] {
  if (plan === null) return [];
  const action = plan.side === 'long' ? 'Buy' : 'Sell';
  const waits = plan.limit !== null;
  return [
    {
      id: 'limit',
      price: plan.limit ?? market.price,
      color: COLORS.entry,
      label: `${action} ${waits ? 'limit' : 'at market'}`,
      draggable: movable && waits,
    },
    {
      id: 'stop',
      price: plan.stop,
      color: COLORS.stop,
      label: `Stop ${distanceOf(plan, 'stop', market)}`,
      draggable: movable,
    },
    {
      id: 'target',
      price: plan.target,
      color: COLORS.target,
      label: `Target ${distanceOf(plan, 'target', market)}`,
      draggable: movable,
    },
  ];
}

export const levelLines = (levels: readonly number[]): PriceLine[] =>
  levels.map((price) => ({ id: 'level', price, color: COLORS.level, label: '', draggable: false }));

/** A tap draws a support or a resistance; a tap on one takes it away. */
export function toggledLevel(levels: readonly number[], price: number, near: number): number[] {
  const hit = levels
    .filter((x) => Math.abs(x - price) <= near)
    .toSorted((a, b) => Math.abs(a - price) - Math.abs(b - price))[0];
  return hit === undefined ? [...levels, price] : levels.filter((x) => x !== hit);
}

/** What the order is worth, or why it cannot be placed. */
export function planText(plan: Plan, { price, costs }: Market): { readonly problem: boolean; readonly text: string } {
  const problem = planProblem(plan, price);
  if (problem !== null) return { problem: true, text: problem };
  const entry = plan.limit ?? price;
  const risk = Math.abs(entry - plan.stop);
  const reward = (Math.abs(plan.target - entry) / risk).toFixed(1);
  const share = ((100 * costs * entry) / risk).toFixed(0);
  return { problem: false, text: `You risk 1 to win ${reward}. Costs take about ${share}% of the risk.` };
}
