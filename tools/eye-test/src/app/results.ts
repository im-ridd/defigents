import type { Answer } from '../data/answer-log.ts';
import type { Candle } from '../domain/candles.ts';
import type { DeckDefinition, DeckQuestion } from '../domain/deck.ts';
import { seededRandom } from '../domain/random.ts';
import { follow, resultInRisks, sign, type Costs, type Plan, type Side, type Trade } from '../domain/trade.ts';
import { checks, shareWorseThan, summarize, type Summary } from '../domain/verdict.ts';
import type { DeckView, Group, ResultsView, Reveal } from './contract.ts';

/** An answer next to what the market did. Real prices. */
export interface AnsweredQuestion {
  readonly answer: Answer;
  readonly plan: Plan | null;
  readonly question: DeckQuestion;
  readonly coin: string;
  readonly waitedMinutes: number;
  readonly price: number;
  /** Average range of an hourly candle. */
  readonly range: number;
  readonly costs: Costs;
  /** The move of the last four hours. */
  readonly move: number;
  readonly future: readonly Candle[];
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
    coin: x.coin,
    at: new Date(x.question.at).toISOString(),
    rule: x.question.rule,
    side: x.plan?.side ?? null,
    risks: results.get(x.answer.question) ?? null,
  }));
}

export function buildResults(deck: DeckDefinition, view: DeckView, answers: readonly AnsweredQuestion[]): ResultsView {
  const plans = answers.flatMap((x) => (x.plan ? [{ ...x, plan: x.plan }] : []));
  const done: Done[] = plans.flatMap((x) => {
    const trade = follow(x.plan, x.price, x.future, deck, x.costs);
    return trade ? [{ ...x, trade }] : [];
  });
  const finished = view.answered >= view.questions;
  const net = done.map((x) => resultInRisks(x.trade));
  const doubleCosts = done.map((x) => resultInRisks(x.trade, 2));
  const shapes = plans.map((x) => shapeOf(x.plan, x));
  const table = shapes.map((shape) => answers.map((x) => tryShape(shape, x, deck)));
  const betterThanChance =
    done.length === 0 ? null : shareWorseThan(summarize(net).mean, table, seededRandom(deck.seed));
  const conditions = checks({ net, doubleCosts, betterThanChance });
  return {
    deck: view,
    passes: answers.length - plans.length,
    neverFilled: plans.length - done.length,
    net: summarize(net),
    doubleCosts: summarize(doubleCosts),
    free: summarize(done.map((x) => resultInRisks(x.trade, 0))),
    averageReturn: summarize(done.map((x) => x.trade.gross - x.trade.cost)).mean,
    betterThanChance,
    robot: {
      name: deck.robot === 'against-move' ? 'Always against the last 4 hours' : 'Always with the last 4 hours',
      summary: robot(deck, answers, shapes),
    },
    checks: conditions,
    passed: finished && !deck.practice ? conditions.every((x) => x.passed) : null,
    groups: groupsOf(done),
    reveal: finished ? reveal(answers, done) : [],
  };
}
