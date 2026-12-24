import {
  compareDecimals,
  decimal,
  divideDecimals,
  multiplyDecimals,
  negateDecimal,
  roundDecimal,
  roundToSignificant,
  subtractDecimals,
  sumDecimals,
  type DecimalString,
} from '@defigents/core';
import {
  closingPrices,
  crossingCost,
  newFundingBook,
  openingPrices,
  type FundingPosition,
  type PairBooks,
  type PairPrices,
} from './book.ts';
import { FUNDING_RULES, FUNDING_VENUE_TERMS, type FundingVenue } from './config.ts';
import {
  HeldPairs,
  nameOf,
  signed,
  yearly,
  type FundingClosing,
  type FundingEvent,
  type HeldPairsState,
  type Quotes,
} from './held.ts';
import { quoteKey, roundTripFees, tradable, yearlySpread, type FundingPair } from './pairs.ts';
import {
  planCapital,
  planEnd,
  planHold,
  planLeg,
  PLAN_RULES,
  planRounds,
  type PointsPlanConfig,
} from './plan-config.ts';

/**
 * A points plan step by step (ADR 0047). At every round it opens up to three pairs, the cheapest to
 * hold until the next one, then leaves them alone: closing them for others is what makes the volume.
 * A pair that does not fit in what is left to spend is not opened, and the round goes on without it.
 */

const HOUR = 3_600_000;
const DAY = 86_400_000;
const DAYS_A_YEAR = 365;
const ZERO = decimal('0');
const SIZE_DIGITS = 5;
const SIZE_DECIMALS = 8;

/** Why a plan is over: it cost as much as allowed, or its last day passed. */
export type PlanEnding = 'budget' | 'ended';

/** What a plan found the last time it looked for pairs. */
export interface PlanLook {
  readonly at: number;
  /** The most a pair could cost, as a fraction of a leg. */
  readonly allowed: number;
  /** The pairs whose order books were read, the cheapest first; without a cost where a book was too thin. */
  readonly pairs: readonly (FundingPair & { readonly spread: number; readonly cost: number | null })[];
}

export interface PointsPlanState extends HeldPairsState {
  /** The hour it started in: the rounds are counted from here. */
  readonly startedAt: number;
  /** The round going on, from 0, and the pairs opened in it so far. */
  round: number;
  opened: number;
  /** The rounds that passed, by how many of their pairs were opened. */
  past: { readonly full: number; readonly partial: number; readonly skipped: number };
  /** The last round each coin sits out, so that none is closed and opened again. */
  resting: Readonly<Record<string, number>>;
  /** When to look for the missing pairs. */
  lookAt: number;
  look: PlanLook | null;
  /** What closing each open pair would cost, by position, at the last order books read. */
  exits: Readonly<Record<string, DecimalString>>;
  /** Null while it goes on. */
  ending: PlanEnding | null;
}

/** A pair as far as the quotes tell, before its order books. */
export interface PlanPair extends FundingPair {
  /** Yearly difference in funding; never negative, as the short goes where longs pay the most. */
  readonly spread: number;
  /** What holding it until the next round would cost, as a fraction of a leg. */
  readonly cost: number;
}

/** The same at the prices of its order books. */
export interface PlanOffer extends PlanPair {
  readonly size: DecimalString;
  readonly fill: PairPrices;
  /** What closing it at once would give. */
  readonly back: PairPrices;
}

/** Where a plan stands. */
export interface PlanProgress {
  /** Rounds in all, and the one going on, from 1. */
  readonly rounds: number;
  readonly round: number;
  /** Null in the last round, and once the plan is over. */
  readonly nextRoundAt: number | null;
  /** USD traded on the campaign's venue; asked by the rounds so far; asked by the whole plan. */
  readonly volume: DecimalString;
  readonly due: DecimalString;
  readonly total: DecimalString;
  /** What it cost so far, closing everything now included; negative while it is ahead. */
  readonly spent: DecimalString;
}

export function newPointsPlan(config: PointsPlanConfig, at: number): PointsPlanState {
  const startedAt = hourOf(at);
  return {
    book: newFundingBook({ capital: planCapital(config), venues: [config.campaign, config.opposite] }),
    fundedHour: startedAt - HOUR,
    estimatedHours: 0,
    startedAt,
    round: 0,
    opened: 0,
    past: { full: 0, partial: 0, skipped: 0 },
    resting: {},
    lookAt: startedAt,
    look: null,
    exits: {},
    ending: null,
  };
}

const FINISHED: Readonly<Record<PlanEnding | 'stopped', string>> = {
  stopped: 'Stopped',
  budget: 'Stopped at its maximum cost',
  ended: 'Its last day passed',
};

const NO_OTHER_COIN = 'no other coin is traded enough on both venues at about the same price';

const hourOf = (at: number): number => Math.floor(at / HOUR) * HOUR;
const isShortOfMargin = (free: DecimalString, margin: DecimalString): boolean => compareDecimals(free, margin) < 0;
const times = (amount: DecimalString, count: number): DecimalString => multiplyDecimals(amount, decimal(String(count)));
const half = (amount: DecimalString): DecimalString => divideDecimals(amount, decimal('2'), 6) ?? ZERO;

export class PointsPlan extends HeldPairs {
  readonly #state: PointsPlanState;
  readonly #config: PointsPlanConfig;
  /** USD of each leg. */
  readonly #leg: DecimalString;

  /** Works on `state` in place. */
  constructor(state: PointsPlanState, config: PointsPlanConfig) {
    super(state, { name: 'plan', capital: planCapital(config) });
    this.#state = state;
    this.#config = config;
    this.#leg = planLeg(config);
  }

  get venues(): readonly FundingVenue[] {
    return [this.#config.campaign, this.#config.opposite];
  }

  /** Follows both prices of a pair or neither: one of them alone would look like a gain, or a loss. */
  override follow(quotes: Quotes): void {
    const answered = new Set([...quotes.values()].map((q) => q.venue));
    if (this.venues.every((venue) => answered.has(venue))) super.follow(quotes);
  }

  /** Keeps what closing each pair now would cost; one whose order books were not read keeps its last. */
  weigh(books: ReadonlyMap<number, PairBooks>): void {
    const exitOf = (position: FundingPosition): DecimalString => {
      const read = books.get(position.id);
      const back = read && closingPrices(read, position.size);
      return back === undefined ? (this.#state.exits[position.id] ?? ZERO) : this.book.exitCost(position, back);
    };
    this.#state.exits = Object.fromEntries(this.book.positions.map((p) => [p.id, exitOf(p)]));
  }

  /** What the plan cost so far, closing everything now included; negative while it is ahead. */
  spent(): DecimalString {
    const exits = this.book.positions.map((p) => this.#state.exits[p.id] ?? ZERO);
    return sumDecimals([negateDecimal(this.result()), ...exits]);
  }

  /** Whether everything has to be closed for good, and why. Once decided it stays so. */
  judge(now: number): PlanEnding | null {
    if (this.#state.ending !== null) return this.#state.ending;
    if (now >= planEnd(this.#config)) this.#state.ending = 'ended';
    else if (compareDecimals(this.spent(), this.#config.maxCost) >= 0) this.#state.ending = 'budget';
    return this.#state.ending;
  }

  /** Goes on to the round of `now`, keeping count of the ones that passed. */
  turn(now: number): FundingEvent[] {
    const state = this.#state;
    const round = Math.min(Math.floor((now - state.startedAt) / this.#roundLength()), this.#rounds() - 1);
    if (round <= state.round) return [];
    const { past, opened } = state;
    // After a long stop of the worker, the rounds in between had no pair of their own either.
    const firstEmpty = opened === 0 ? state.round : state.round + 1;
    const empty = Array.from({ length: round - firstEmpty }, (_, i) => firstEmpty + i + 1);
    state.past = {
      full: past.full + (opened >= PLAN_RULES.slots ? 1 : 0),
      partial: past.partial + (opened > 0 && opened < PLAN_RULES.slots ? 1 : 0),
      skipped: past.skipped + empty.length,
    };
    state.round = round;
    state.opened = 0;
    state.lookAt = now;
    state.resting = Object.fromEntries(Object.entries(state.resting).filter(([, last]) => last >= round));
    return empty.map((number) => ({
      kind: 'skipped',
      message: `Round ${String(number)} passed without a pair: its ${this.#config.volume} USD of volume are missing`,
      details: { round: number },
    }));
  }

  /** The pairs of the rounds before: they stay until the round going on has one of its own, open or chosen now. */
  outdated(chosen: number): FundingClosing[] {
    if (this.#state.opened + chosen === 0) return [];
    const start = this.#state.startedAt + this.#state.round * this.#roundLength();
    return this.book.positions
      .filter((position) => position.openedAt < start)
      .map((position) => ({ position, reason: 'round' }));
  }

  /** Once a day while pairs are missing, unless the round is nearly over: a pair is opened to be held. */
  isLookDue(now: number): boolean {
    const { opened, lookAt } = this.#state;
    return opened < PLAN_RULES.slots && now >= lookAt && this.#leaveAt() - hourOf(now) >= planHold(this.#config);
  }

  /** The pairs worth asking the order books of, the cheapest first as far as the quotes tell. */
  search(averages: ReadonlyMap<string, number>, quotes: Quotes, now: number): PlanPair[] {
    return this.#known(averages, quotes)
      .filter((pair) => !this.#isTaken(pair.coin) && pair.spread <= FUNDING_RULES.maxSpread && tradable(pair, quotes))
      .map((pair) => ({ ...pair, cost: roundTripFees(pair) + quotedCrossing(pair, quotes) - this.#earned(pair, now) }))
      .sort((a, b) => a.cost - b.cost)
      .slice(0, PLAN_RULES.tries);
  }

  /** The coins of the campaign's venue whose funding is known well enough on both. */
  #known(averages: ReadonlyMap<string, number>, quotes: Quotes): (FundingPair & { readonly spread: number })[] {
    const { campaign, opposite } = this.#config;
    const coins = [...quotes.values()].filter((q) => q.venue === campaign).map((q) => q.coin);
    return coins.flatMap((coin) => {
      const spread = yearlySpread({ coin, short: campaign, long: opposite }, averages);
      if (spread === undefined) return [];
      const sides: readonly [FundingVenue, FundingVenue] = spread < 0 ? [opposite, campaign] : [campaign, opposite];
      return [{ coin, short: sides[0], long: sides[1], spread: Math.abs(spread) }];
    });
  }

  /** Held now, or in the round before. */
  #isTaken(coin: string): boolean {
    const last = this.#state.resting[coin];
    return (last !== undefined && last >= this.#state.round) || this.book.positions.some((p) => p.coin === coin);
  }

  /** The funding a pair would receive until it leaves, as a fraction of a leg. */
  #earned({ spread }: { readonly spread: number }, now: number): number {
    return (spread * (this.#leaveAt() - now)) / (DAYS_A_YEAR * DAY);
  }

  /** No pair to ask about: says why, and waits a day. */
  wait(averages: ReadonlyMap<string, number>, quotes: Quotes, now: number): FundingEvent {
    this.#looked(now, []);
    return this.#missing(
      this.#known(averages, quotes).length === 0
        ? `the funding of both venues has to be known for ${String(FUNDING_RULES.minHours)} hours first`
        : NO_OTHER_COIN,
    );
  }

  /**
   * The cheapest of the pairs whose order books were read, as many as the round still misses, if they fit
   * in what is left to spend. When some are missing the event says why, and the plan looks again in a day.
   */
  choose(
    pairs: readonly PlanPair[],
    books: ReadonlyMap<string, PairBooks>,
    quotes: Quotes,
    now: number,
  ): { readonly chosen: readonly PlanOffer[]; readonly events: readonly FundingEvent[] } {
    const read = pairs.filter((pair) => books.has(pair.coin));
    const offers = read.flatMap((pair) => this.#offer(pair, books.get(pair.coin), quotes, now));
    offers.sort((a, b) => a.cost - b.cost);
    const thin = read.filter((pair) => !offers.some((o) => o.coin === pair.coin));
    this.#looked(now, [...offers, ...thin.map((pair) => ({ ...pair, cost: null }))]);
    const allowed = this.#allowance();
    const missing = PLAN_RULES.slots - this.#state.opened;
    const chosen = offers.filter((o) => o.cost <= allowed).slice(0, missing);
    if (chosen.length === missing) return { chosen, events: [] };
    const next = offers[chosen.length];
    if (next !== undefined) {
      const why = `the cheapest left, ${next.coin}, would cost ${this.#usdc(next.cost)} USDC and ${this.#usdc(allowed)} are allowed`;
      return { chosen, events: [this.#missing(why, chosen.length)] };
    }
    const why = offers.length < pairs.length ? 'the other order books are too thin' : NO_OTHER_COIN;
    return { chosen, events: [this.#missing(why, chosen.length)] };
  }

  /** A pair at the prices of its order books; none when they are too thin for it. */
  #offer(pair: PlanPair, books: PairBooks | undefined, quotes: Quotes, now: number): PlanOffer[] {
    const mark = quotes.get(quoteKey(this.#config.campaign, pair.coin))?.mark;
    const coins = mark === undefined ? undefined : divideDecimals(this.#leg, mark, 12);
    if (books === undefined || coins === undefined) return [];
    const size = roundToSignificant(coins, SIZE_DIGITS, SIZE_DECIMALS, 'down');
    const fill = openingPrices(books, size);
    const back = closingPrices(books, size);
    if (fill === undefined || back === undefined) return [];
    const cost = roundTripFees(pair) + crossingCost(fill, back) - this.#earned(pair, now);
    return [{ ...pair, cost, size, fill, back }];
  }

  /** What is left to spend, split between the pairs still to open, as a fraction of a leg. */
  #allowance(): number {
    const { round, opened } = this.#state;
    const pairs = (this.#rounds() - round) * PLAN_RULES.slots - opened;
    const left = Number(subtractDecimals(this.#config.maxCost, this.spent()));
    return left / (pairs * Number(this.#leg));
  }

  #looked(now: number, pairs: PlanLook['pairs']): void {
    this.#state.look = {
      at: now,
      allowed: this.#allowance(),
      pairs: pairs.map(({ coin, short, long, spread, cost }) => ({ coin, short, long, spread, cost })),
    };
    // On the hour, so that a step a few seconds early does not put it off.
    this.#state.lookAt = hourOf(now) + DAY;
  }

  #missing(why: string, chosen = 0): FundingEvent {
    const { round, opened } = this.#state;
    const missing = PLAN_RULES.slots - opened - chosen;
    return {
      kind: 'skipped',
      message: `Round ${String(round + 1)} misses ${String(missing)} of its ${String(PLAN_RULES.slots)} pairs: ${why}`,
      details: { round: round + 1, missing },
    };
  }

  /** Opens the pairs chosen, after evening out the two accounts when one is short of margin for them. */
  openAll(chosen: readonly PlanOffer[], now: number): FundingEvent[] {
    const margin = divideDecimals(this.#leg, decimal(String(FUNDING_RULES.leverage)), 6) ?? ZERO;
    const moved = chosen.length === 0 ? [] : this.#even(times(margin, chosen.length));
    return [...moved, ...chosen.map((offer) => this.#open(offer, margin, now))];
  }

  #even(margin: DecimalString): FundingEvent[] {
    const { campaign, opposite } = this.#config;
    const free = (venue: FundingVenue): DecimalString => this.book.freeOn(venue);
    const [poor, rich] =
      compareDecimals(free(campaign), free(opposite)) < 0 ? [campaign, opposite] : [opposite, campaign];
    if (!isShortOfMargin(free(poor), margin)) return [];
    const moved = this.move(rich, poor, half(subtractDecimals(free(rich), free(poor))));
    return moved === undefined ? [] : [moved];
  }

  #open(offer: PlanOffer, margin: DecimalString, now: number): FundingEvent {
    const { coin, short, long, spread, cost, size, fill, back } = offer;
    const name = `${coin}, short on ${nameOf(short)} and long on ${nameOf(long)}`;
    const details = { coin, short, long, size, spread, cost, shortPrice: fill.short, longPrice: fill.long };
    if ([short, long].some((venue) => isShortOfMargin(this.book.freeOn(venue), margin))) {
      return { kind: 'skipped', message: `Left out ${name}: a venue has too little margin for it`, details };
    }
    const position = this.book.open(offer, size, fill, now);
    this.#state.exits = { ...this.#state.exits, [position.id]: this.book.exitCost(position, back) };
    this.#state.opened += 1;
    this.#rest(coin, this.#state.round + 1);
    return {
      kind: 'opened',
      message: `Opened ${name}: about ${this.#usdc(cost)} USDC for this round, with ${yearly(spread)} of funding`,
      details,
    };
  }

  override close(closing: FundingClosing, books: PairBooks | undefined): FundingEvent {
    const event = super.close(closing, books);
    if (event.kind === 'closed') this.#rest(closing.position.coin, this.#state.round);
    return event;
  }

  /** The coin is not opened again before round `last` is over. */
  #rest(coin: string, last: number): void {
    const { resting } = this.#state;
    this.#state.resting = { ...resting, [coin]: Math.max(resting[coin] ?? 0, last) };
  }

  progress(): PlanProgress {
    const { round, ending } = this.#state;
    const { campaign, volume } = this.#config;
    const rounds = this.#rounds();
    const total = times(volume, rounds);
    return {
      rounds,
      round: round + 1,
      nextRoundAt: ending !== null || this.#isLast() ? null : this.#leaveAt(),
      volume: this.book.volumeOn(campaign),
      // The pairs of the round going on have made only the half of opening.
      due: ending === null ? subtractDecimals(times(volume, round + 1), half(volume)) : total,
      total,
      spent: this.spent(),
    };
  }

  override finish(): FundingEvent {
    const { campaign } = this.#config;
    const result = this.result();
    const volume = this.book.volumeOn(campaign);
    const how = FINISHED[this.#state.ending ?? 'stopped'];
    return {
      kind: 'stopped',
      message: `${how}: ${signed(result)} USDC for ${roundDecimal(volume, 0)} USD of volume on ${nameOf(campaign)}`,
      details: { result, volume },
    };
  }

  #roundLength(): number {
    return this.#config.everyDays * DAY;
  }

  #rounds(): number {
    return planRounds(this.#config, this.#state.startedAt);
  }

  #isLast(): boolean {
    return this.#state.round + 1 >= this.#rounds();
  }

  /** When the pairs of the round going on leave: at the next one, or with the plan. */
  #leaveAt(): number {
    if (this.#isLast()) return planEnd(this.#config);
    return this.#state.startedAt + (this.#state.round + 1) * this.#roundLength();
  }

  /** A share of a leg in USDC, for people to read. */
  #usdc(share: number): string {
    return (share * Number(this.#leg)).toFixed(2);
  }
}

/** Going in and out at the prices the venues quote, where they do: the order books say the rest. */
function quotedCrossing({ coin, short, long }: FundingPair, quotes: Quotes): number {
  return [short, long]
    .filter((venue) => FUNDING_VENUE_TERMS[venue].singleMaker === true)
    .reduce((sum, venue) => sum + Number(quotes.get(quoteKey(venue, coin))?.spread ?? 0), 0);
}
