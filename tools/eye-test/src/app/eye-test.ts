import { aggregate, DAY, HOUR, MINUTE, type Candle } from '../domain/candles.ts';
import type { DeckDefinition, DeckQuestion } from '../domain/deck.ts';
import { EyeTestError } from '../domain/errors.ts';
import { atr } from '../domain/indicators.ts';
import { follow, planProblem, resultInRisks, type Costs, type Plan, type Trade } from '../domain/trade.ts';
import type { AnswerLog } from '../data/answer-log.ts';
import type { CandleStore } from '../data/candle-store.ts';
import type { Deck, DeckStore } from '../data/deck-store.ts';
import { drawCharts, HISTORY } from './charts.ts';
import type { AnswerRequest, DeckView, FinishedView, OutcomeView, QuestionView, ResultsView } from './contract.ts';
import { progressOf, type Progress } from './progress.ts';
import { buildResults, type AnsweredQuestion } from './results.ts';

/** Paid by an order that waits, on every coin. */
const LIMIT_COST = 0.00015;
/** Always the same past, so that the range shown and the one used in the results are the same. */
const RANGE_HISTORY = 10 * DAY;

/** A question at the moment it is looked at, with real prices and times. Never leaves the server like this. */
interface Situation {
  readonly now: number;
  readonly price: number;
  readonly range: number;
  readonly scale: number;
  readonly costs: Costs;
  readonly past: readonly Candle[];
}

export class EyeTest {
  readonly #candles: CandleStore;
  readonly #decks: DeckStore;
  readonly #log: AnswerLog;
  readonly #clock: () => Date;

  constructor(candles: CandleStore, decks: DeckStore, log: AnswerLog, clock: () => Date = () => new Date()) {
    this.#candles = candles;
    this.#decks = decks;
    this.#log = log;
    this.#clock = clock;
  }

  decks(): DeckView[] {
    return this.#decks.definitions().map((deck) => this.#view(deck, this.#progress(deck.id)));
  }

  current(deckId: string): QuestionView | FinishedView {
    const { definition, questions } = this.#decks.get(deckId);
    const progress = this.#progress(deckId);
    const deck = this.#view(definition, progress);
    const question = questions[progress.next];
    if (!question) return { deck, finished: true };
    const at = this.#situation(question, progress.waitedMinutes, HISTORY);
    return {
      deck,
      finished: false,
      number: progress.next,
      price: at.price * at.scale,
      range: at.range * at.scale,
      costs: at.costs.market * 2,
      waitedMinutes: progress.waitedMinutes,
      waitLeftMinutes: definition.waitHours * 60 - progress.waitedMinutes,
      holdHours: definition.holdHours,
      fillHours: definition.fillHours,
      reasons: definition.reasons,
      charts: drawCharts(at.past, at),
    };
  }

  /** Lets some time go by before deciding. */
  wait(deckId: string, number: number, minutes: number): QuestionView | FinishedView {
    const { definition } = this.#open(deckId, number);
    const { waitedMinutes } = this.#progress(deckId);
    const allowed = Number.isInteger(minutes) && minutes > 0 && minutes % 5 === 0;
    if (!allowed || waitedMinutes + minutes > definition.waitHours * 60) {
      throw new EyeTestError(
        'cannot-wait',
        `One can wait ${definition.waitHours} hours at most, in steps of 5 minutes.`,
      );
    }
    this.#log.append(deckId, { type: 'wait', question: number, minutes, loggedAt: this.#clock().toISOString() });
    return this.current(deckId);
  }

  answer(deckId: string, request: AnswerRequest): OutcomeView {
    const { definition, question } = this.#open(deckId, request.question);
    const at = this.#situation(question, this.#progress(deckId).waitedMinutes, HISTORY);
    if (request.plan) {
      const problem = planProblem(request.plan, at.price * at.scale);
      if (problem !== null) throw new EyeTestError('bad-plan', problem);
      if (request.reasons.length === 0 && request.note.trim() === '') {
        throw new EyeTestError('no-reason', 'Pick at least one reason, or write one.');
      }
    }
    this.#log.append(deckId, { type: 'answer', ...request, loggedAt: this.#clock().toISOString() });
    return this.#outcome(definition, question, at, request.plan);
  }

  results(deckId: string): ResultsView {
    const deck = this.#decks.get(deckId);
    const progress = this.#progress(deckId);
    return buildResults(deck.definition, this.#view(deck.definition, progress), this.#answered(deck, progress));
  }

  #outcome(deck: DeckDefinition, question: DeckQuestion, at: Situation, plan: Plan | null): OutcomeView {
    const future = this.#future(deck, question, at.now);
    const trade = plan ? follow(realPlan(plan, at.scale), at.price, future, deck, at.costs) : null;
    const until = Math.max(at.now + deck.holdHours * HOUR, trade?.exitTime ?? 0);
    const shown = future.filter((x) => x.t < until);
    const charts = drawCharts([...at.past, ...shown], at, until - at.now);
    if (!plan) return { status: 'passed', trade: null, charts };
    return { status: trade ? 'closed' : 'never-filled', trade: trade && tradeView(trade, plan, at), charts };
  }

  #open(deckId: string, number: number): { definition: DeckDefinition; question: DeckQuestion } {
    const { definition, questions } = this.#decks.get(deckId);
    const question = questions[number];
    if (!question || number !== this.#progress(deckId).next) {
      throw new EyeTestError('not-current', 'This question has already been answered. Reload the page.');
    }
    return { definition, question };
  }

  #answered(deck: Deck, progress: Progress): AnsweredQuestion[] {
    return progress.answers.flatMap(({ answer, waitedMinutes }) => {
      const question = deck.questions[answer.question];
      if (!question) return [];
      const at = this.#situation(question, waitedMinutes, RANGE_HISTORY + DAY);
      const future = this.#future(deck.definition, question, at.now);
      const before = at.past.findLast((x) => x.t < at.now - 4 * HOUR)?.c ?? at.price;
      const plan = answer.plan && realPlan(answer.plan, at.scale);
      return [
        {
          answer,
          plan,
          question,
          coin: this.#candles.get(question.series).coin,
          waitedMinutes,
          price: at.price,
          range: at.range,
          costs: at.costs,
          move: at.price - before,
          future,
        },
      ];
    });
  }

  #situation(question: DeckQuestion, waitedMinutes: number, history: number): Situation {
    const now = question.at + waitedMinutes * MINUTE;
    const past = this.#candles.read(question.series, now - history, now);
    const price = past.at(-1)?.c;
    const start = past.findLast((x) => x.t < question.at)?.c;
    if (price === undefined || start === undefined)
      throw new EyeTestError('no-candles', 'The candles of this question are missing.');
    const hours = aggregate(
      past.filter((x) => x.t >= now - RANGE_HISTORY),
      '1h',
    );
    const { marketCost } = this.#candles.get(question.series);
    return {
      now,
      price,
      past,
      scale: 100 / start,
      range: atr(hours).at(-1) ?? price * 0.01,
      costs: { market: marketCost, limit: LIMIT_COST },
    };
  }

  #future(deck: DeckDefinition, question: DeckQuestion, now: number): Candle[] {
    return this.#candles.read(question.series, now, now + (deck.fillHours + deck.holdHours) * HOUR);
  }

  #progress(deckId: string): Progress {
    return progressOf(this.#log.read(deckId));
  }

  #view(deck: DeckDefinition, progress: Progress): DeckView {
    const { id, title, question, practice, questions } = deck;
    return { id, title, question, practice, questions, answered: progress.answers.length };
  }
}

function realPlan(plan: Plan, scale: number): Plan {
  return {
    side: plan.side,
    limit: plan.limit === null ? null : plan.limit / scale,
    stop: plan.stop / scale,
    target: plan.target / scale,
  };
}

function tradeView(trade: Trade, plan: Plan, at: Situation): NonNullable<OutcomeView['trade']> {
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
