import { HOUR, MINUTE } from './bars.ts';
import { drawCharts, lineOf, type Charts, type Disguise } from './charts.ts';
import type { DeckDefinition } from './deck.ts';
import { InvalidDeckError, InvalidEyeAnswerError } from './errors.ts';
import { planProblem, type Plan, type Side } from './plan.ts';
import { checkReasons, type EyeAnswer } from './progress.ts';
import { barsUntil, type DeckQuestion } from './question.ts';
import { follow, resultInRisks, type Costs, type ExitReason, type Trade } from './trade.ts';

/** Paid by an order that waits, on every coin. */
const LIMIT_COST = 0.00015;
/** Ten days of hourly candles: always the same past, so the range shown is the one the results use. */
const RANGE_HOURS = 240;

/** A question at the moment it is looked at, with real prices and times. Never leaves the server like this. */
export interface Situation extends Disguise {
  readonly price: number;
  /** The average range of an hourly candle. */
  readonly range: number;
  readonly costs: Costs;
}

export function situationOf({ at, bars, marketCost }: DeckQuestion, waitedMinutes: number): Situation {
  const now = at + waitedMinutes * MINUTE;
  const price = barsUntil(bars, now, '5m', 1).at(-1)?.close;
  const start = bars.past['5m'].at(-1)?.close;
  if (price === undefined || start === undefined) throw new InvalidDeckError('The candles of a question are missing');
  const hours = barsUntil(bars, now, '1h', RANGE_HOURS);
  return {
    now,
    price,
    scale: 100 / start,
    range: lineOf({ type: 'atr' }, hours).at(-1) ?? price * 0.01,
    costs: { market: marketCost, limit: LIMIT_COST },
  };
}

export interface AskedQuestion {
  readonly price: number;
  /** The average range of an hourly candle, in the same unit as the price: a first guess for stop and target. */
  readonly range: number;
  /** Cost of buying and selling at market, as a fraction of the price. */
  readonly costs: number;
  readonly charts: Charts;
}

/** What the person sees: the past only, without the coin or the date. */
export function ask(question: DeckQuestion, waitedMinutes: number): AskedQuestion {
  const at = situationOf(question, waitedMinutes);
  return {
    price: at.price * at.scale,
    range: at.range * at.scale,
    costs: at.costs.market * 2,
    charts: drawCharts(question.bars, at),
  };
}

export interface Outcome {
  readonly status: 'passed' | 'never-filled' | 'closed';
  readonly trade: null | {
    readonly side: Side;
    readonly entry: number;
    readonly exit: number;
    /** From the decision. */
    readonly entryMinutes: number;
    readonly exitMinutes: number;
    readonly reason: ExitReason;
    /** A fraction of the entry price, and multiples of the risk, costs included. */
    readonly net: number;
    readonly risks: number;
  };
  /** The same charts, with what happened next. */
  readonly charts: Charts;
}

/** Real prices from the ones shown. */
export function realPlan(plan: Plan, scale: number): Plan {
  return {
    side: plan.side,
    limit: plan.limit === null ? null : plan.limit / scale,
    stop: plan.stop / scale,
    target: plan.target / scale,
  };
}

function tradeView(trade: Trade, plan: Plan, at: Situation): NonNullable<Outcome['trade']> {
  return {
    side: plan.side,
    entry: trade.entry * at.scale,
    exit: trade.exit * at.scale,
    entryMinutes: (trade.entryTime - at.now) / MINUTE,
    exitMinutes: (trade.exitTime - at.now) / MINUTE,
    reason: trade.reason,
    net: trade.gross - trade.cost,
    risks: resultInRisks(trade),
  };
}

/** Checks an answer and says how it went; whoever calls saves it before showing this. */
export function settle(
  deck: DeckDefinition,
  question: DeckQuestion,
  waitedMinutes: number,
  answer: EyeAnswer,
): Outcome {
  const at = situationOf(question, waitedMinutes);
  const { plan } = answer;
  const problem = plan && planProblem(plan, at.price * at.scale);
  if (problem !== null) throw new InvalidEyeAnswerError(problem);
  checkReasons(deck, answer);
  const future = question.bars.future.filter((x) => x.time >= at.now);
  const trade = plan ? follow(realPlan(plan, at.scale), at.price, future, deck, at.costs) : null;
  const until = Math.max(at.now + deck.holdHours * HOUR, trade?.exitTime ?? 0);
  const charts = drawCharts(question.bars, at, until);
  if (!plan) return { status: 'passed', trade: null, charts };
  return { status: trade ? 'closed' : 'never-filled', trade: trade && tradeView(trade, plan, at), charts };
}
