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
  type PerpBook,
  type PerpBookLevel,
} from '@defigents/core';
import { FUNDING_RULES, takerFeeOf, type FundingVenue } from './config.ts';
import type { FundingPair } from './pairs.ts';

/**
 * The simulated accounts of a funding trial (ADR 0045): one per venue, because money on a venue is
 * margin there and nowhere else. Plain JSON, saved after every step.
 */

const ZERO = decimal('0');
/** Amounts are kept to a millionth of a cent. */
const PLACES = 8;
const PRICE_PLACES = 12;

export const money = (value: DecimalString): DecimalString => roundDecimal(value, PLACES);

export interface FundingAccount {
  /** USDC on the venue, without the open positions' price result. */
  cash: DecimalString;
  /** What makes points: USD traded, and USD of open positions times the hours they were held. */
  volume: DecimalString;
  positionHours: DecimalString;
  fees: DecimalString;
  /** Funding received, minus what was paid. */
  funding: DecimalString;
}

export interface FundingLeg {
  readonly venue: FundingVenue;
  readonly entry: DecimalString;
  mark: DecimalString;
  fees: DecimalString;
  funding: DecimalString;
}

export interface FundingPosition {
  readonly id: number;
  readonly coin: string;
  /** Coins, the same on both legs. */
  readonly size: DecimalString;
  readonly openedAt: number;
  /** Yearly difference in funding it was opened for. */
  readonly spread: number;
  readonly short: FundingLeg;
  readonly long: FundingLeg;
}

/** A closed pair, in USDC. */
export interface FundingResult {
  readonly price: DecimalString;
  readonly funding: DecimalString;
  readonly fees: DecimalString;
  readonly net: DecimalString;
}

export interface FundingBookState {
  accounts: Partial<Record<FundingVenue, FundingAccount>>;
  /** USDC on no venue yet, only for who puts it there when a pair needs it. */
  aside?: DecimalString;
  positions: FundingPosition[];
  nextId: number;
  closed: { count: number; price: DecimalString; funding: DecimalString; fees: DecimalString; net: DecimalString };
  transfers: { count: number; cost: DecimalString };
}

/** The two prices of a pair, one per leg. */
export interface PairPrices {
  readonly short: DecimalString;
  readonly long: DecimalString;
}

export interface PairBooks {
  readonly short: PerpBook;
  readonly long: PerpBook;
}

/** The capital in equal parts between the venues; who keeps it aside starts each of them with nothing. */
export function newFundingBook({
  capital,
  venues,
}: {
  readonly capital: DecimalString;
  readonly venues: readonly FundingVenue[];
}): FundingBookState {
  const share = divideDecimals(capital, decimal(String(venues.length)), PLACES) ?? ZERO;
  const account = (): FundingAccount => ({
    cash: share,
    volume: ZERO,
    positionHours: ZERO,
    fees: ZERO,
    funding: ZERO,
  });
  return {
    accounts: Object.fromEntries(venues.map((v) => [v, account()])),
    positions: [],
    nextId: 1,
    closed: { count: 0, price: ZERO, funding: ZERO, fees: ZERO, net: ZERO },
    transfers: { count: 0, cost: ZERO },
  };
}

/** The mean price of taking `size` coins from one side of a book; undefined when it is too thin. */
export function fillPrice(levels: readonly PerpBookLevel[], size: DecimalString): DecimalString | undefined {
  let left = size;
  let paid = ZERO;
  for (const level of levels) {
    const taken = compareDecimals(level.size, left) < 0 ? level.size : left;
    paid = addDecimals(paid, multiplyDecimals(taken, level.price));
    left = subtractDecimals(left, taken);
    if (compareDecimals(left, ZERO) === 0) return divideDecimals(paid, size, PRICE_PLACES);
  }
  return undefined;
}

/** What opening a pair would fill at: the short sells into the bids, the long buys the asks. */
export function openingPrices(books: PairBooks, size: DecimalString): PairPrices | undefined {
  const short = fillPrice(books.short.bids, size);
  const long = fillPrice(books.long.asks, size);
  return short === undefined || long === undefined ? undefined : { short, long };
}

export function closingPrices(books: PairBooks, size: DecimalString): PairPrices | undefined {
  const short = fillPrice(books.short.asks, size);
  const long = fillPrice(books.long.bids, size);
  return short === undefined || long === undefined ? undefined : { short, long };
}

/** What going in and out of both books costs, as a fraction of the position. */
export function crossingCost(fill: PairPrices, back: PairPrices): number {
  const short = 1 - Number(fill.short) / Number(back.short);
  const long = Number(fill.long) / Number(back.long) - 1;
  return short + long;
}

const value = (position: FundingPosition, leg: FundingLeg): DecimalString => multiplyDecimals(position.size, leg.mark);

/** What the price did to a leg at `price`. */
function priceResult(position: FundingPosition, leg: FundingLeg, price: DecimalString): DecimalString {
  const move = subtractDecimals(price, leg.entry);
  return multiplyDecimals(position.size, leg === position.short ? negateDecimal(move) : move);
}

export const legsOf = (position: FundingPosition): readonly [FundingLeg, FundingLeg] => [position.short, position.long];

export class FundingBook {
  readonly #state: FundingBookState;

  /** Works on `state` in place. */
  constructor(state: FundingBookState) {
    this.#state = state;
  }

  get positions(): readonly FundingPosition[] {
    return this.#state.positions;
  }

  get venues(): FundingVenue[] {
    return Object.keys(this.#state.accounts) as FundingVenue[];
  }

  /** The account's money with its positions at their last prices. */
  equityOn(venue: FundingVenue): DecimalString {
    const results = this.#legsOn(venue).map(([position, leg]) => priceResult(position, leg, leg.mark));
    return sumDecimals([this.#account(venue).cash, ...results]);
  }

  equity(): DecimalString {
    return money(sumDecimals([this.aside, ...this.venues.map((v) => this.equityOn(v))]));
  }

  /** The money on no venue. */
  get aside(): DecimalString {
    return this.#state.aside ?? ZERO;
  }

  /** The value of the positions held on a venue, without the ones `leaving`. */
  exposureOn(venue: FundingVenue, leaving: readonly FundingPosition[] = []): DecimalString {
    const staying = this.#legsOn(venue).filter(([position]) => !leaving.includes(position));
    return sumDecimals([ZERO, ...staying.map(([position, leg]) => value(position, leg))]);
  }

  /** USD traded on a venue so far. */
  volumeOn(venue: FundingVenue): DecimalString {
    return this.#account(venue).volume;
  }

  /** What a venue can still take as margin, once the positions `leaving` are closed at their last prices. */
  freeOn(venue: FundingVenue, leaving?: readonly FundingPosition[]): DecimalString {
    const exposure = this.exposureOn(venue, leaving);
    const used = divideDecimals(exposure, decimal(String(FUNDING_RULES.leverage)), PLACES) ?? ZERO;
    return subtractDecimals(this.equityOn(venue), used);
  }

  /** The venue's equity as a share of its positions; undefined when it holds none. */
  marginOn(venue: FundingVenue): number | undefined {
    const exposure = Number(this.exposureOn(venue));
    return exposure === 0 ? undefined : Number(this.equityOn(venue)) / exposure;
  }

  /** What a position made so far at its last prices, its opening fees paid. */
  resultOf(position: FundingPosition): FundingResult {
    const price = money(sumDecimals(legsOf(position).map((leg) => priceResult(position, leg, leg.mark))));
    const funding = addDecimals(position.short.funding, position.long.funding);
    const fees = addDecimals(position.short.fees, position.long.fees);
    return { price, funding, fees, net: subtractDecimals(addDecimals(price, funding), fees) };
  }

  /** What closing a position at `fill` would take from its last prices: the books and the fees. */
  exitCost(position: FundingPosition, fill: PairPrices): DecimalString {
    const costOf = (leg: FundingLeg, price: DecimalString): DecimalString => {
      const lost = subtractDecimals(priceResult(position, leg, leg.mark), priceResult(position, leg, price));
      const notional = multiplyDecimals(position.size, price);
      return addDecimals(lost, multiplyDecimals(notional, takerFeeOf(leg.venue, position.coin)));
    };
    return money(addDecimals(costOf(position.short, fill.short), costOf(position.long, fill.long)));
  }

  open(
    pair: FundingPair & { readonly spread: number },
    size: DecimalString,
    fill: PairPrices,
    at: number,
  ): FundingPosition {
    const leg = (venue: FundingVenue, entry: DecimalString): FundingLeg => ({
      venue,
      entry,
      mark: entry,
      fees: this.#trade(venue, pair.coin, multiplyDecimals(size, entry)),
      funding: ZERO,
    });
    const position: FundingPosition = {
      id: this.#state.nextId,
      coin: pair.coin,
      size,
      openedAt: at,
      spread: pair.spread,
      short: leg(pair.short, fill.short),
      long: leg(pair.long, fill.long),
    };
    this.#state.positions.push(position);
    this.#state.nextId += 1;
    return position;
  }

  close(position: FundingPosition, fill: PairPrices): FundingResult {
    const settle = (leg: FundingLeg, price: DecimalString): DecimalString => {
      const result = money(priceResult(position, leg, price));
      leg.fees = addDecimals(leg.fees, this.#trade(leg.venue, position.coin, multiplyDecimals(position.size, price)));
      const account = this.#account(leg.venue);
      account.cash = addDecimals(account.cash, result);
      return result;
    };
    const price = addDecimals(settle(position.short, fill.short), settle(position.long, fill.long));
    const funding = addDecimals(position.short.funding, position.long.funding);
    const fees = addDecimals(position.short.fees, position.long.fees);
    const net = subtractDecimals(addDecimals(price, funding), fees);
    const { closed } = this.#state;
    this.#state.closed = {
      count: closed.count + 1,
      price: addDecimals(closed.price, price),
      funding: addDecimals(closed.funding, funding),
      fees: addDecimals(closed.fees, fees),
      net: addDecimals(closed.net, net),
    };
    this.#state.positions = this.#state.positions.filter((p) => p !== position);
    return { price, funding, fees, net };
  }

  /** An hour of funding on a leg, at its last price: a positive rate is paid by longs to shorts. */
  accrue(position: FundingPosition, leg: FundingLeg, rate: DecimalString): void {
    const held = value(position, leg);
    const owed = money(multiplyDecimals(held, rate));
    const received = leg === position.short ? owed : negateDecimal(owed);
    const account = this.#account(leg.venue);
    leg.funding = addDecimals(leg.funding, received);
    account.funding = addDecimals(account.funding, received);
    account.cash = addDecimals(account.cash, received);
    account.positionHours = addDecimals(account.positionHours, money(held));
  }

  /** Moves USDC between two venues, the cost taken from what arrives. */
  transfer(from: FundingVenue, to: FundingVenue, amount: DecimalString): void {
    const { transferCost } = FUNDING_RULES;
    const [source, target] = [this.#account(from), this.#account(to)];
    source.cash = subtractDecimals(source.cash, amount);
    target.cash = addDecimals(target.cash, subtractDecimals(amount, transferCost));
    const { count, cost } = this.#state.transfers;
    this.#state.transfers = { count: count + 1, cost: addDecimals(cost, transferCost) };
  }

  /** Puts on a venue money that was on none: only leaving a venue costs. */
  deposit(venue: FundingVenue, amount: DecimalString): void {
    const account = this.#account(venue);
    this.#state.aside = subtractDecimals(this.aside, amount);
    account.cash = addDecimals(account.cash, amount);
  }

  /** Pays the fee of an order of `notional` on a venue and counts its volume; returns the fee. */
  #trade(venue: FundingVenue, coin: string, notional: DecimalString): DecimalString {
    const account = this.#account(venue);
    const fee = money(multiplyDecimals(notional, takerFeeOf(venue, coin)));
    account.volume = addDecimals(account.volume, money(notional));
    account.fees = addDecimals(account.fees, fee);
    account.cash = subtractDecimals(account.cash, fee);
    return fee;
  }

  #legsOn(venue: FundingVenue): [FundingPosition, FundingLeg][] {
    return this.#state.positions.flatMap((position) =>
      legsOf(position)
        .filter((leg) => leg.venue === venue)
        .map((leg): [FundingPosition, FundingLeg] => [position, leg]),
    );
  }

  #account(venue: FundingVenue): FundingAccount {
    const account = this.#state.accounts[venue];
    if (account === undefined) throw new TypeError(`No account on ${venue}`);
    return account;
  }
}
