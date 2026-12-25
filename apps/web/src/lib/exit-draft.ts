import type { ExitStepBody, ProtectPositionBody, VenuePriceRule } from '@defigents/api-contract';
import { decimalsOf, isPositive, scaled, unscaled } from './decimal-text.ts';

/**
 * The exits of an order or of an open position as they are typed (Agents 3-7a, 8-4d): take profits
 * and stops, each at a price or at a percent from the entry and for a share of the position, and the
 * exits the engine keeps. Made into what the API takes, or into what is wrong with them.
 */

export type ExitKind = 'take-profit' | 'stop';

/** A take profit or a stop as typed. */
export interface StepDraft {
  /** Only for the page to tell the steps apart. */
  id: string;
  /** The field typed last, its price or its percent from the entry: the other one follows. */
  by: 'price' | 'move';
  typed: string;
  /** The share of the position it closes. */
  percent: string;
}

/** The exits as typed, for a new order or for a position already open. */
export interface ExitDraft {
  /** The shares of each kind add up to 100 at most. */
  takeProfits: StepDraft[];
  stopLosses: StepDraft[];
  trailing: { on: boolean; unit: 'percent' | 'usdc'; value: string; activation: string };
  breakeven: { on: boolean; percent: string };
  /** `datetime-local` text, in the browser's time zone. */
  closeAt: { on: boolean; at: string };
}

export type ExitsBody = Omit<ProtectPositionBody, 'market'>;

export type Checked<T> = { value: T } | { problem: string };

/** What the exits are measured against. */
export interface ExitFrame {
  long: boolean;
  /** Where gains and losses count from: the entry of the position, or where the order starts. */
  from: number;
  /** The price now (or the limit): take profits go beyond it, stops before it. */
  now: number;
  /** Coins of the position; null while unknown. */
  size: number | null;
  rule: VenuePriceRule;
  /** The smallest value of an order, in USDC. */
  minNotional: number;
}

/** Take profits, and stops, of one position at a time: the API's limit. */
export const MAX_STEPS = 4;

function blankStep(id: string, percent: number): StepDraft {
  return { id, by: 'price', typed: '', percent: String(percent) };
}

/** Nothing typed yet, with the shares still without a take profit and without a stop. */
export function emptyExits(takeProfitShare = 100, stopShare = 100): ExitDraft {
  return {
    takeProfits: [blankStep('tp-0', takeProfitShare)],
    stopLosses: [blankStep('sl-0', stopShare)],
    trailing: { on: false, unit: 'percent', value: '', activation: '' },
    breakeven: { on: false, percent: '' },
    closeAt: { on: false, at: '' },
  };
}

export const EMPTY_EXITS: ExitDraft = emptyExits();

function totalShare(steps: readonly { percent: string }[]): number {
  return steps.reduce((sum, step) => sum + (Number(step.percent) || 0), 0);
}

/** One more step: for what the others leave, or with everything split evenly when they leave nothing. */
export function addStep(steps: readonly StepDraft[], id: string): StepDraft[] {
  const left = 100 - totalShare(steps);
  if (left >= 1) return [...steps, blankStep(id, Math.floor(left))];
  const count = steps.length + 1;
  const share = Math.floor(100 / count);
  const last = 100 - share * (count - 1);
  return [...steps.map((step) => ({ ...step, percent: String(share) })), blankStep(id, last)];
}

/** One step less; the only one left closes everything. */
export function removeStep(steps: readonly StepDraft[], id: string): StepDraft[] {
  const next = steps.filter((step) => step.id !== id);
  return next.length === 1 ? next.map((step) => ({ ...step, percent: '100' })) : next;
}

/** The same exits for another market: percents stay, prices of the old one go. */
export function withoutPrices(draft: ExitDraft): ExitDraft {
  const cleared = (steps: readonly StepDraft[]): StepDraft[] =>
    steps.map((step) => (step.by === 'price' ? { ...step, typed: '' } : step));
  const { trailing } = draft;
  return {
    ...draft,
    takeProfits: cleared(draft.takeProfits),
    stopLosses: cleared(draft.stopLosses),
    trailing: { ...trailing, value: trailing.unit === 'usdc' ? '' : trailing.value, activation: '' },
  };
}

/** A price as the venue writes it, the nearest to this one: its tick, or its significant figures. */
export function priceOnVenue(price: number, rule: VenuePriceRule): string {
  if (rule.kind === 'tick') {
    const decimals = decimalsOf(rule.tick);
    const ticks = BigInt(Math.round(price / Number(rule.tick)));
    return unscaled(ticks * (scaled(rule.tick, decimals) ?? 1n), decimals);
  }
  const places = rule.figures - 1 - Math.floor(Math.log10(price));
  const decimals = Math.min(Math.max(places, 0), rule.maxDecimals);
  return unscaled(BigInt(Math.round(price * 10 ** decimals)), decimals);
}

/** Which way the exit lies from the entry: up for the take profit of a long and the stop of a short. */
function direction(kind: ExitKind, long: boolean): 1 | -1 {
  return (kind === 'take-profit') === long ? 1 : -1;
}

const SIGNED_PERCENT = /^-?\d{1,4}(?:\.\d{1,4})?$/u;

/** The price of a step, typed or worked out from its percent; empty when it has none. */
export function stepPrice(step: StepDraft, kind: ExitKind, frame: ExitFrame | null): string {
  const typed = step.typed.trim();
  if (step.by === 'price') return typed;
  if (frame === null || !SIGNED_PERCENT.test(typed)) return '';
  const price = frame.from * (1 + (direction(kind, frame.long) * Number(typed)) / 100);
  return isPositive(price) ? priceOnVenue(price, frame.rule) : '';
}

/**
 * The percent of a step from the entry, typed or worked out from its price: the gain of a take
 * profit, the loss of a stop. Below zero when it is the other way round (a stop that locks a gain in).
 */
export function stepMove(step: StepDraft, kind: ExitKind, frame: ExitFrame | null): string {
  const typed = step.typed.trim();
  if (step.by === 'move') return typed;
  const price = Number(typed);
  if (frame === null || !isPositive(price)) return '';
  return String(Number((direction(kind, frame.long) * (price / frame.from - 1) * 100).toFixed(2)));
}

export interface StepOutcome {
  price: number;
  /** The share of the position it closes. */
  percent: number;
  /** Coins it closes, about, and what it gives in USDC from the entry; null without a size. */
  coins: number | null;
  pnl: number | null;
}

/** What a step would give at its price; null while its price or its share is missing. */
export function stepOutcome(step: StepDraft, kind: ExitKind, frame: ExitFrame): StepOutcome | null {
  const price = Number(stepPrice(step, kind, frame));
  const percent = Number(step.percent);
  if (!isPositive(price) || !isPositive(percent)) return null;
  if (frame.size === null) return { price, percent, coins: null, pnl: null };
  const coins = (frame.size * percent) / 100;
  return { price, percent, coins, pnl: (frame.long ? price - frame.from : frame.from - price) * coins };
}

function typedSteps(steps: readonly StepDraft[]): StepDraft[] {
  return steps.filter((step) => step.typed.trim() !== '');
}

/** The share of the position the stops typed close; 0 when there is none. */
export function typedShare(steps: readonly StepDraft[]): number {
  return totalShare(typedSteps(steps));
}

const STEP_NAME = { 'take-profit': 'take profit', stop: 'stop loss' } as const;

/** Too small for the venue. A stop for the whole position always goes: it closes what there is. */
function isTooSmall({ price, percent }: ExitStepBody, kind: ExitKind, frame: ExitFrame): boolean {
  if (frame.size === null || (kind === 'stop' && percent === 100)) return false;
  return ((frame.size * percent) / 100) * Number(price) < frame.minNotional;
}

function stepsOf(steps: readonly StepDraft[], kind: ExitKind, frame: ExitFrame): Checked<ExitStepBody[] | undefined> {
  const typed = typedSteps(steps);
  if (typed.length === 0) return { value: undefined };
  const name = STEP_NAME[kind];
  const body = typed.map((step) => ({ price: stepPrice(step, kind, frame), percent: Number(step.percent) }));
  if (body.some((step) => !isPositive(Number(step.price)))) return { problem: `Enter a valid ${name} price` };
  const above = direction(kind, frame.long) === 1;
  const beyond = (price: number): boolean => (above ? price > frame.now : price < frame.now);
  if (body.some((step) => !beyond(Number(step.price)))) {
    return { problem: `The ${name} must be ${above ? 'above' : 'below'} the price` };
  }
  if (body.some(({ percent }) => !Number.isInteger(percent) || percent < 1) || totalShare(typed) > 100) {
    return { problem: `The ${name} shares must be whole percents, 100% in all at most` };
  }
  if (body.some((step) => isTooSmall(step, kind, frame))) {
    return { problem: `Each ${name} must be worth at least ${String(frame.minNotional)} USDC` };
  }
  return { value: body };
}

/** A percent typed with at most two decimals, in basis points (1.5 → 150); null when it is not one. */
export function bpsOf(percent: string): number | null {
  const units = scaled(percent, 2);
  if (units === null || decimalsOf(percent.trim()) > 2) return null;
  return Number(units);
}

function trailingOf(trailing: ExitDraft['trailing'], now: number): Checked<ExitsBody['trailing']> {
  if (!trailing.on) return { value: undefined };
  const activation = trailing.activation.trim() === '' ? {} : { activationPrice: trailing.activation.trim() };
  if (trailing.unit === 'percent') {
    const bps = bpsOf(trailing.value);
    if (bps === null || bps < 10 || bps > 5000)
      return { problem: 'The trailing distance must be between 0.1% and 50%' };
    return { value: { unit: 'bps', value: bps, ...activation } };
  }
  const amount = Number(trailing.value);
  if (!isPositive(amount) || amount >= now) {
    return { problem: 'The trailing distance must be above zero and below the price' };
  }
  return { value: { unit: 'price', value: trailing.value.trim(), ...activation } };
}

function breakevenOf(breakeven: ExitDraft['breakeven']): Checked<number | undefined> {
  if (!breakeven.on) return { value: undefined };
  const bps = bpsOf(breakeven.percent);
  if (bps === null || bps <= 10 || bps > 5000) return { problem: 'The break-even gain must be between 0.11% and 50%' };
  return { value: bps };
}

const MINUTE_MS = 60_000;
const MAX_CLOSE_AHEAD_MS = 30 * 86_400_000;

function closeAtOf(closeAt: ExitDraft['closeAt'], today: Date): Checked<string | undefined> {
  if (!closeAt.on) return { value: undefined };
  const at = new Date(closeAt.at);
  const ahead = at.getTime() - today.getTime();
  if (Number.isNaN(ahead) || ahead < MINUTE_MS || ahead > MAX_CLOSE_AHEAD_MS) {
    return { problem: 'The closing time must be between a minute and 30 days from now' };
  }
  return { value: at.toISOString() };
}

/** The exits as the API takes them, or what is wrong with them. */
export function exitsOf(draft: ExitDraft, frame: ExitFrame, today: Date): Checked<ExitsBody> {
  const takeProfits = stepsOf(draft.takeProfits, 'take-profit', frame);
  if ('problem' in takeProfits) return takeProfits;
  const stopLosses = stepsOf(draft.stopLosses, 'stop', frame);
  if ('problem' in stopLosses) return stopLosses;
  const trailing = trailingOf(draft.trailing, frame.now);
  if ('problem' in trailing) return trailing;
  const breakeven = breakevenOf(draft.breakeven);
  if ('problem' in breakeven) return breakeven;
  const closeAt = closeAtOf(draft.closeAt, today);
  if ('problem' in closeAt) return closeAt;
  const body: ExitsBody = {};
  if (takeProfits.value) body.takeProfits = takeProfits.value;
  if (stopLosses.value) body.stopLosses = stopLosses.value;
  if (trailing.value) body.trailing = trailing.value;
  if (breakeven.value !== undefined) body.breakevenAfterBps = breakeven.value;
  if (closeAt.value !== undefined) body.closeAt = closeAt.value;
  return { value: body };
}

/** At least one exit is asked. */
export function hasExits(body: ExitsBody): boolean {
  return Object.keys(body).length > 0;
}
