import type { Bar } from '@defigents/strategies';
import { HOUR } from './bars.ts';
import type { DeckDefinition, MomentRule } from './deck.ts';
import { sign, type Plan, type Side } from './plan.ts';
import type { EyeAnswer } from './progress.ts';
import { realPlan, situationOf } from './question-view.ts';
import type { DeckQuestion } from './question.ts';
import { seededRandom } from './random.ts';
import { follow, resultInRisks, type Costs, type Trade } from './trade.ts';
import { checks, shareWorseThan, summarize, type Check, type Summary } from './verdict.ts';

/** An answer next to what the market did, with only the candles the results need. Real prices. */
export interface AnsweredQuestion {
  readonly answer: EyeAnswer;
  readonly plan: Plan | null;
  readonly question: Pick<DeckQuestion, 'coin' | 'at' | 'rule'>;
  readonly waitedMinutes: number;
  readonly price: number;
  /** Average range of an hourly candle. */
  readonly range: number;
  readonly costs: Costs;
  /** The move of the last four hours. */
  readonly move: number;
  readonly future: readonly Bar[];
}

const MOVE_HOURS = 4;

export function answered(question: DeckQuestion, answer: EyeAnswer, waitedMinutes: number): AnsweredQuestion {
  const { now, price, range, scale, costs } = situationOf(question, waitedMinutes);
  const { coin, at, rule, bars } = question;
  const before = [...bars.past['5m'], ...bars.future].findLast((x) => x.time < now - MOVE_HOURS * HOUR)?.close ?? price;
  return {
    answer,
    plan: answer.plan && realPlan(answer.plan, scale),
    question: { coin, at, rule },
    waitedMinutes,
    price,
    range,
    costs,
    move: price - before,
    future: bars.future.filter((x) => x.time >= now),
  };
}

export interface Group {
  readonly by: string;
  readonly name: string;
  readonly summary: Summary;
}

export interface Reveal {
  readonly number: number;
  readonly coin: string;
  readonly at: string;
  readonly rule: MomentRule['kind'];
  readonly side: Side | null;
  readonly risks: number | null;
}

export interface Results {
  readonly passes: number;
  readonly neverFilled: number;
  readonly net: Summary;
  readonly doubleCosts: Summary;
  readonly free: Summary;
  /** The average result as a fraction of the position. */
  readonly averageReturn: number;
  readonly betterThanChance: number | null;
  readonly robot: Summary;
  readonly checks: Check[];
  /** Null until the last question, and always for a practice deck. */
  readonly passed: boolean | null;
  readonly groups: Group[];
  /** Coins and dates stay hidden until the last question. */
  readonly reveal: Reveal[];
}

interface Done extends AnsweredQuestion {
  readonly plan: Plan;
  readonly trade: Trade;
}

/** A plan without its question: distances in average ranges, so that it can be tried elsewhere. */
interface Shape {
  readonly side: Side;
  readonly limit: number | null;
  readonly stop: number;
  readonly target: number;
}

function shapeOf(plan: Plan, { price, range }: AnsweredQuestion): Shape {
  const way = sign(plan.side);
  const entry = plan.limit ?? price;
  return {
    side: plan.side,
    limit: plan.limit === null ? null : ((price - plan.limit) * way) / range,
    stop: ((entry - plan.stop) * way) / range,
    target: ((plan.target - entry) * way) / range,
  };
}

function planFrom(shape: Shape, { price, range }: AnsweredQuestion): Plan {
  const way = sign(shape.side);
  const entry = shape.limit === null ? price : price - way * shape.limit * range;
  return {
    side: shape.side,
    limit: shape.limit === null ? null : entry,
    stop: entry - way * shape.stop * range,
    target: entry + way * shape.target * range,
  };
}

function tryShape(shape: Shape, on: AnsweredQuestion, deck: DeckDefinition): number | null {
  const trade = follow(planFrom(shape, on), on.price, on.future, deck, on.costs);
  return trade && resultInRisks(trade);
}

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? 1;
}

/** The simple rule on every question seen, passes included, with the person's usual distances. */
function robot(deck: DeckDefinition, answers: readonly AnsweredQuestion[], shapes: readonly Shape[]): Summary {
  const stop = median(shapes.map((x) => x.stop));
  const target = median(shapes.map((x) => x.target));
  const results = answers.map((x) => {
    const long = x.move > 0 === (deck.robot === 'with-move');
    return tryShape({ side: long ? 'long' : 'short', limit: null, stop, target }, x, deck);
  });
  return summarize(results.filter((x) => x !== null));
}

function groupsOf(done: readonly Done[]): Group[] {
  const labels: Record<string, (x: Done) => readonly string[]> = {
    Reason: (x) => (x.answer.reasons.length > 0 ? x.answer.reasons : ['Only a note']),
    Side: (x) => [x.plan.side === 'long' ? 'Long' : 'Short'],
    Entry: (x) => [x.plan.limit === null ? 'At market' : 'Limit order'],
    Timing: (x) => [x.waitedMinutes === 0 ? 'Decided at once' : 'Watched first'],
    Moment: (x) => [x.question.rule],
    Exit: (x) => [x.trade.reason],
  };
  return Object.entries(labels).flatMap(([by, names]) => {
    const found = new Map<string, number[]>();
    for (const x of done) {
      for (const name of names(x)) found.set(name, [...(found.get(name) ?? []), resultInRisks(x.trade)]);
    }
    const groups = [...found].map(([name, values]) => ({ by, name, summary: summarize(values) }));
    return groups.sort((a, b) => b.summary.count - a.summary.count);
  });
}

function reveal(answers: readonly AnsweredQuestion[], done: readonly Done[]): Reveal[] {
  const results = new Map(done.map((x) => [x.answer.question, resultInRisks(x.trade)]));
  return answers.map((x) => ({
    number: x.answer.question,
    coin: x.question.coin,
    at: new Date(x.question.at).toISOString(),
    rule: x.question.rule,
    side: x.plan?.side ?? null,
    risks: results.get(x.answer.question) ?? null,
  }));
}

export function buildResults(deck: DeckDefinition, answers: readonly AnsweredQuestion[]): Results {
  const plans = answers.flatMap((x) => (x.plan ? [{ ...x, plan: x.plan }] : []));
  const done: Done[] = plans.flatMap((x) => {
    const trade = follow(x.plan, x.price, x.future, deck, x.costs);
    return trade ? [{ ...x, trade }] : [];
  });
  const finished = answers.length >= deck.questions;
  const net = done.map((x) => resultInRisks(x.trade));
  const doubleCosts = done.map((x) => resultInRisks(x.trade, 2));
  const shapes = plans.map((x) => shapeOf(x.plan, x));
  const table = shapes.map((shape) => answers.map((x) => tryShape(shape, x, deck)));
  const betterThanChance =
    done.length === 0 ? null : shareWorseThan(summarize(net).mean, table, seededRandom(deck.seed));
  const conditions = checks({ net, doubleCosts, betterThanChance });
  return {
    passes: answers.length - plans.length,
    neverFilled: plans.length - done.length,
    net: summarize(net),
    doubleCosts: summarize(doubleCosts),
    free: summarize(done.map((x) => resultInRisks(x.trade, 0))),
    averageReturn: summarize(done.map((x) => x.trade.gross - x.trade.cost)).mean,
    betterThanChance,
    robot: robot(deck, answers, shapes),
    checks: conditions,
    passed: finished && !deck.practice ? conditions.every((x) => x.passed) : null,
    groups: groupsOf(done),
    reveal: finished ? reveal(answers, done) : [],
  };
}
