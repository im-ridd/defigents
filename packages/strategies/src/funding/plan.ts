import {
  addDecimals,
  compareDecimals,
  decimal,
  divideDecimals,
  multiplyDecimals,
  negateDecimal,
  roundDecimal,
  subtractDecimals,
  sumDecimals,
  type DecimalString,
} from '@defigents/core';
import { closingPrices, legsOf, newFundingBook, type FundingPosition, type PairBooks } from './book.ts';
import { FUNDING_RULES, type FundingVenue } from './config.ts';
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
import { quoteKey, type FundingPair } from './pairs.ts';
import {
  cheapestPairs,
  costOfMoves,
  costPerLeg,
  marginMoves,
  stillMissing,
  type MarginMove,
  type PricedPair,
} from './plan-choice.ts';
import {
  planCapital,
  planEnd,
  planHold,
  planLeg,
  PLAN_RULES,
  planRounds,
  venuesIn,
  type CampaignVenue,
  type PointsPlanConfig,
} from './plan-config.ts';
import {
  comparedIn,
  leftFor,
  priceAll,
  searchPairs,
  type Lack,
  type LeftOver,
  type LookedPair,
  type PlanOffer,
  type PlanSearch,
  type ReadPair,
} from './plan-search.ts';

/**
 * A points plan step by step (ADR 0047). At every round it opens up to three legs on each campaign's venue,
 * in the pairs that are the cheapest to hold until the next one, then leaves them alone: closing them for
 * others is what makes the volume. What does not fit in what is left to spend is not opened, and the round
 * goes on without it.
 */

const HOUR = 3_600_000;
const DAY = 86_400_000;
const DAYS_A_YEAR = 365;
const ZERO = decimal('0');
/** Pairs kept of the last look, for whoever reads it. */
const SHOWN_PAIRS = 12;

/** Why a plan is over: it cost as much as allowed, or its last day passed. */
export type PlanEnding = 'budget' | 'ended';

/** What a plan found the last time it looked for pairs. */
export interface PlanLook {
  readonly at: number;
  /** The most a leg of a campaign could cost, as a fraction of it. */
  readonly allowed: number;
  /** What it compared: the pairs chosen, and the best ones of the other coins. */
  readonly pairs: readonly LookedPair[];
}

export interface PointsPlanState extends HeldPairsState {
  /** The hour it started in: the rounds are counted from here. */
  readonly startedAt: number;
  /** The round going on, from 0, and the legs opened in it so far on each campaign's venue. */
  round: number;
  opened: Partial<Record<CampaignVenue, number>>;
  /** The rounds that passed, by how many of their legs were opened. */
  past: { readonly full: number; readonly partial: number; readonly skipped: number };
  /** The last round a coin sits out on a venue, so that none is closed and opened again there. */
  resting: Readonly<Record<string, number>>;
  /** When to look for the missing pairs. */
  lookAt: number;
  look: PlanLook | null;
  /** What closing each open pair would cost, by position, at the last order books read. */
  exits: Readonly<Record<string, DecimalString>>;
  /** Null while it goes on. */
  ending: PlanEnding | null;
}

/** Where a plan stands. */
export interface PlanProgress {
  /** Rounds in all, and the one going on, from 1. */
  readonly rounds: number;
  readonly round: number;
  /** Null in the last round, and once the plan is over. */
  readonly nextRoundAt: number | null;
  /** USD traded on each campaign's venue. */
  readonly volumes: readonly { readonly venue: CampaignVenue; readonly volume: DecimalString }[];
  /** Asked on each of them by the rounds so far, and by the whole plan. */
  readonly due: DecimalString;
  readonly total: DecimalString;
  /** What it cost so far, closing everything now included; negative while it is ahead. */
  readonly spent: DecimalString;
}

export interface PlanChoice {
  readonly chosen: readonly PlanOffer[];
  readonly events: readonly FundingEvent[];
}

export function newPointsPlan(config: PointsPlanConfig, at: number): PointsPlanState {
  const startedAt = hourOf(at);
  return {
    // The money goes on a venue when a pair needs it there.
    book: { ...newFundingBook({ capital: ZERO, venues: venuesIn(config) }), aside: planCapital(config) },
    fundedHour: startedAt - HOUR,
    estimatedHours: 0,
    startedAt,
    round: 0,
    opened: {},
    past: { full: 0, partial: 0, skipped: 0 },
    resting: {},
    lookAt: startedAt,
    look: null,
    exits: {},
    ending: null,
  };
}

/** The plans started on 2026-12-24 count the pairs of their only campaign, and a coin rests on both their venues. */
export type SavedPointsPlan = Omit<PointsPlanState, 'opened'> & { readonly opened: PointsPlanState['opened'] | number };

/** A plan as its last step saved it; a new one before the first. */
export function pointsPlanState(saved: SavedPointsPlan | null, config: PointsPlanConfig, at: number): PointsPlanState {
  if (saved === null) return newPointsPlan(config, at);
  const { opened, resting } = saved;
  if (typeof opened !== 'number') return { ...saved, opened };
  const onEach = Object.entries(resting).flatMap(([coin, last]) =>
    venuesIn(config).map((venue) => [quoteKey(venue, coin), last] as const),
  );
  return {
    ...saved,
    opened: Object.fromEntries(config.campaigns.map((c) => [c, opened])),
    resting: Object.fromEntries(onEach),
  };
}

const FINISHED: Readonly<Record<PlanEnding | 'stopped', string>> = {
  stopped: 'Stopped',
  budget: 'Stopped at its maximum cost',
  ended: 'Its last day passed',
};

const LACK_TEXT: Readonly<Record<Lack, string>> = {
  unread: 'its prices could not be read',
  unknown: `the funding of both venues has to be known for ${String(FUNDING_RULES.minHours)} hours first`,
  none: 'no other coin is traded enough on both venues at about the same price',
  thin: 'the other order books are too thin',
};

const NOTHING: PlanChoice = { chosen: [], events: [] };

const hourOf = (at: number): number => Math.floor(at / HOUR) * HOUR;
const times = (amount: DecimalString, count: number): DecimalString => multiplyDecimals(amount, decimal(String(count)));
const half = (amount: DecimalString): DecimalString => divideDecimals(amount, decimal('2'), 6) ?? ZERO;
const inWords = new Intl.ListFormat('en-US');
const namesOf = (venues: readonly FundingVenue[]): string => inWords.format(venues.map(nameOf));

export class PointsPlan extends HeldPairs {
  readonly #state: PointsPlanState;
  readonly #config: PointsPlanConfig;
  /** USD of each leg, and the margin it takes. */
  readonly #leg: DecimalString;
  readonly #margin: DecimalString;

  /** Works on `state` in place. */
  constructor(state: PointsPlanState, config: PointsPlanConfig) {
    super(state, { name: 'plan', capital: planCapital(config) });
    this.#state = state;
    this.#config = config;
    this.#leg = planLeg(config);
    this.#margin = divideDecimals(this.#leg, decimal(String(FUNDING_RULES.leverage)), 6) ?? ZERO;
  }

  get venues(): readonly FundingVenue[] {
    return venuesIn(this.#config);
  }

  /** The venues it holds a leg on now. */
  get holding(): readonly FundingVenue[] {
    return [...new Set(this.book.positions.flatMap((p) => legsOf(p).map((leg) => leg.venue)))];
  }

  /** Follows both prices of a pair or neither: one of them alone would look like a gain, or a loss. */
  override follow(quotes: Quotes): void {
    const answered = new Set<string>([...quotes.values()].map((q) => q.venue));
    const whole = this.book.positions.filter((p) => legsOf(p).every((leg) => answered.has(leg.venue)));
    this.followOnly(quotes, whole);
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
    const { past } = state;
    const isFull = this.#missing().size === 0;
    const isEmpty = this.#openedLegs() === 0;
    // After a long stop of the worker, the rounds in between had no pair of their own either.
    const firstEmpty = isEmpty ? state.round : state.round + 1;
    const empty = Array.from({ length: round - firstEmpty }, (_, i) => firstEmpty + i + 1);
    state.past = {
      full: past.full + (isFull ? 1 : 0),
      partial: past.partial + (isFull || isEmpty ? 0 : 1),
      skipped: past.skipped + empty.length,
    };
    state.round = round;
    state.opened = {};
    state.lookAt = now;
    state.resting = Object.fromEntries(Object.entries(state.resting).filter(([, last]) => last >= round));
    return empty.map((number) => ({
      kind: 'skipped',
      message: `Round ${String(number)} passed without a pair: its volume on ${namesOf(this.#config.campaigns)} is missing`,
      details: { round: number },
    }));
  }

  /** The pairs of the rounds before: each stays until one of its campaigns has a new one, open or chosen now. */
  outdated(chosen: readonly PricedPair[]): FundingClosing[] {
    const missing = stillMissing(this.#missing(), chosen);
    const start = this.#state.startedAt + this.#state.round * this.#roundLength();
    const isReplaced = (venue: FundingVenue): boolean =>
      this.#config.campaigns.some((c) => c === venue && (missing.get(c) ?? 0) < PLAN_RULES.slots);
    return this.book.positions
      .filter((p) => p.openedAt < start && legsOf(p).some((leg) => isReplaced(leg.venue)))
      .map((position) => ({ position, reason: 'round' }));
  }

  /**
   * Once a day while pairs are missing, unless the round is nearly over: a pair is opened to be held. A venue
   * that does not answer is waited for, but not for long.
   */
  isLookDue(now: number, answered: ReadonlySet<string>): boolean {
    if (this.#missing().size === 0 || now < this.#state.lookAt) return false;
    if (this.#leaveAt() - hourOf(now) < planHold(this.#config)) return false;
    return this.#isLate(now) || this.venues.every((venue) => answered.has(venue));
  }

  #isLate(now: number): boolean {
    return now >= hourOf(this.#state.lookAt) + PLAN_RULES.patience * HOUR;
  }

  /** The pairs worth asking the order books of, as far as the quotes tell. */
  search(averages: ReadonlyMap<string, number>, quotes: Quotes, now: number): PlanSearch {
    return searchPairs({
      campaigns: [...this.#missing().keys()],
      opposites: this.#config.opposites,
      averages,
      quotes,
      held: this.#yearsLeft(now),
      isFree: (pair) => !this.#isTaken(pair),
    });
  }

  /** Its coin is held now on one of its venues, or was in the round before. */
  #isTaken({ coin, short, long }: FundingPair): boolean {
    const { round, resting } = this.#state;
    const isHeldOn = (venue: FundingVenue): boolean =>
      this.book.positions.some((p) => p.coin === coin && legsOf(p).some((leg) => leg.venue === venue));
    return [short, long].some((venue) => (resting[quoteKey(venue, coin)] ?? -1) >= round || isHeldOn(venue));
  }

  /**
   * The cheapest way to make the volume the round still misses, with the pairs whose order books were read,
   * if it fits in what is left to spend. When some of it is missing the events say why, and the plan looks
   * again in a day; at the next step, when the prices of a campaign could not be read.
   */
  choose({ pairs, lacks }: PlanSearch, books: ReadonlyMap<string, PairBooks>, quotes: Quotes, now: number): PlanChoice {
    const missing = this.#missing();
    const read = priceAll(pairs, books, { leg: this.#leg, quotes, held: this.#yearsLeft(now) });
    const isUnread = (campaign: CampaignVenue): boolean => {
      const left = leftFor(campaign, { lacks, read, chosen: [], missing });
      return 'lack' in left && left.lack === 'unread';
    };
    const unread = [...missing.keys()].filter(isUnread);
    if (unread.length === missing.size || (unread.length > 0 && !this.#isLate(now))) return NOTHING;
    const chosen = cheapestPairs(
      read.flatMap(({ offer }) => offer ?? []),
      {
        missing,
        allowed: this.#allowance(),
        opposites: this.#config.opposites,
        moving: (some) => this.#moving(some),
      },
    );
    this.#looked(now, read, chosen);
    const left = stillMissing(missing, chosen);
    const events = [...left]
      .filter(([, legs]) => legs > 0)
      .map(([campaign, legs]) =>
        this.#misses(campaign, legs, leftFor(campaign, { lacks, read, chosen, missing: left })),
      );
    return { chosen, events };
  }

  /** What is left to spend, split between the legs still to open on the campaigns' venues, as a fraction of a leg. */
  #allowance(): number {
    const { campaigns, maxCost } = this.#config;
    const legs = (this.#rounds() - this.#state.round) * PLAN_RULES.slots * campaigns.length - this.#openedLegs();
    const left = Number(subtractDecimals(maxCost, this.spent()));
    return left / (legs * Number(this.#leg));
  }

  /** What moving the margin of `pairs` would cost once they take the place of others, as a fraction of a leg. */
  #moving(pairs: readonly PricedPair[]): number {
    const leaving = this.outdated(pairs).map((closing) => closing.position);
    return Number(costOfMoves(this.#movesFor(pairs, leaving))) / Number(this.#leg);
  }

  /** The moves that give each venue the margin of `pairs`, once the positions `leaving` are closed. */
  #movesFor(pairs: readonly FundingPair[], leaving: readonly FundingPosition[] = []): MarginMove[] {
    const needs = new Map<FundingVenue, DecimalString>();
    for (const venue of pairs.flatMap((p) => [p.short, p.long])) {
      needs.set(venue, addDecimals(needs.get(venue) ?? ZERO, this.#margin));
    }
    const free = new Map(this.book.venues.map((venue) => [venue, this.book.freeOn(venue, leaving)]));
    return marginMoves({ needs, free, aside: this.book.aside });
  }

  #looked(now: number, read: readonly ReadPair[], chosen: readonly PlanOffer[]): void {
    const pairs = comparedIn(read, chosen, SHOWN_PAIRS);
    this.#state.look = { at: now, allowed: this.#allowance(), pairs };
    // On the hour, so that a step a few seconds early does not put it off.
    this.#state.lookAt = hourOf(now) + DAY;
  }

  #misses(campaign: CampaignVenue, legs: number, left: LeftOver): FundingEvent {
    const round = this.#state.round + 1;
    return {
      kind: 'skipped',
      message:
        `Round ${String(round)} misses ${String(legs)} of its ${String(PLAN_RULES.slots)} pairs ` +
        `on ${nameOf(campaign)}: ${'lack' in left ? LACK_TEXT[left.lack] : this.#whyNot(left.offer)}`,
      details: { round, campaign, missing: legs },
    };
  }

  #whyNot(offer: PlanOffer): string {
    const allowed = this.#allowance();
    const name = `the cheapest left, ${offer.coin},`;
    // It costs little enough, but it is on another venue than the ones chosen.
    if (costPerLeg(offer) <= allowed) return `${name} is not worth what moving money for it costs`;
    const most = this.#usdc(allowed * offer.campaigns.length);
    return `${name} would cost ${this.#usdc(offer.cost)} USDC and ${most} are allowed`;
  }

  /** Opens the pairs chosen, after putting their margin where it is short. */
  openAll(chosen: readonly PlanOffer[], now: number): FundingEvent[] {
    const moved = this.#movesFor(chosen).flatMap(
      ({ from, to, amount }) => (from === null ? this.put(to, amount) : this.move(from, to, amount)) ?? [],
    );
    return [...moved, ...chosen.map((offer) => this.#open(offer, now))];
  }

  #open(offer: PlanOffer, now: number): FundingEvent {
    const { coin, short, long, campaigns, spread, cost, size, fill, back } = offer;
    const name = `${coin}, short on ${nameOf(short)} and long on ${nameOf(long)}`;
    const details = { coin, short, long, size, spread, cost, shortPrice: fill.short, longPrice: fill.long };
    if ([short, long].some((venue) => compareDecimals(this.book.freeOn(venue), this.#margin) < 0)) {
      return { kind: 'skipped', message: `Left out ${name}: a venue has too little margin for it`, details };
    }
    const position = this.book.open(offer, size, fill, now);
    this.#state.exits = { ...this.#state.exits, [position.id]: this.book.exitCost(position, back) };
    const { opened, round } = this.#state;
    this.#state.opened = { ...opened, ...Object.fromEntries(campaigns.map((c) => [c, (opened[c] ?? 0) + 1])) };
    this.#rest(position, round + 1);
    return {
      kind: 'opened',
      message: `Opened ${name}: about ${this.#usdc(cost)} USDC for this round, with ${yearly(spread)} of funding`,
      details,
    };
  }

  override close(closing: FundingClosing, books: PairBooks | undefined): FundingEvent {
    const event = super.close(closing, books);
    if (event.kind === 'closed') this.#rest(closing.position, this.#state.round);
    return event;
  }

  /** The coin is not opened again on the venues of `position` before round `last` is over. */
  #rest(position: FundingPosition, last: number): void {
    const { resting } = this.#state;
    const keys = legsOf(position).map((leg) => quoteKey(leg.venue, position.coin));
    const longest = keys.map((key) => [key, Math.max(resting[key] ?? 0, last)] as const);
    this.#state.resting = { ...resting, ...Object.fromEntries(longest) };
  }

  /** The legs the round going on still misses on each campaign's venue, where it misses any. */
  #missing(): Map<CampaignVenue, number> {
    const { opened } = this.#state;
    const legs = this.#config.campaigns.map((c) => [c, PLAN_RULES.slots - (opened[c] ?? 0)] as const);
    return new Map(legs.filter(([, missing]) => missing > 0));
  }

  #openedLegs(): number {
    return this.#config.campaigns.reduce((sum, c) => sum + (this.#state.opened[c] ?? 0), 0);
  }

  progress(): PlanProgress {
    const { round, ending } = this.#state;
    const { campaigns, volume } = this.#config;
    const rounds = this.#rounds();
    const total = times(volume, rounds);
    return {
      rounds,
      round: round + 1,
      nextRoundAt: ending !== null || this.#isLast() ? null : this.#leaveAt(),
      volumes: campaigns.map((venue) => ({ venue, volume: this.book.volumeOn(venue) })),
      // The pairs of the round going on have made only the half of opening.
      due: ending === null ? subtractDecimals(times(volume, round + 1), half(volume)) : total,
      total,
      spent: this.spent(),
    };
  }

  override finish(): FundingEvent {
    const result = this.result();
    const { volumes } = this.progress();
    const how = FINISHED[this.#state.ending ?? 'stopped'];
    const made = volumes.map(({ venue, volume }) => `${roundDecimal(volume, 0)} USD on ${nameOf(venue)}`);
    return {
      kind: 'stopped',
      message: `${how}: ${signed(result)} USDC for a volume of ${inWords.format(made)}`,
      details: { result, volumes },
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

  /** How long a pair opened now would be held, in years. */
  #yearsLeft(now: number): number {
    return (this.#leaveAt() - now) / (DAYS_A_YEAR * DAY);
  }

  /** A share of a leg in USDC, for people to read. */
  #usdc(share: number): string {
    return (share * Number(this.#leg)).toFixed(2);
  }
}
