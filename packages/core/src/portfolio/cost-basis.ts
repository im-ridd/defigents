import { addDecimals, compareDecimals, divideDecimals, multiplyDecimals, roundDecimal } from '../decimal-math.ts';
import { decimal, type DecimalString } from '../decimal.ts';

/**
 * Cost basis and profit and loss of the coins (Fase 4b, ADR 0028): one ledger per asset, event by
 * event in time order, at the average cost (the user's choice of 2026-12-04). Values are kept in
 * several units at once (dollars, euros, bitcoin), each at the rate of the event's moment, so the
 * result is right in any currency the user picks. Pure: the caller turns transactions into events
 * and gives each its market value.
 */

/** A value in each unit kept; null where that unit had no rate at the event's moment. */
export type Measures = Readonly<Record<string, DecimalString | null>>;

export type LedgerEvent =
  /** Coins in at their market value (a buy, a reward, an airdrop); null value: price unknown. */
  | {
      readonly type: 'acquire';
      readonly assetId: string;
      readonly amount: DecimalString;
      readonly value: Measures | null;
    }
  /** Coins sold or swapped away at their market value: the profit or loss is realized. */
  | {
      readonly type: 'dispose';
      readonly assetId: string;
      readonly amount: DecimalString;
      readonly value: Measures | null;
    }
  /** Coins out at their average cost, no profit or loss (sent away: a gift, an unlinked exchange). */
  | { readonly type: 'remove'; readonly assetId: string; readonly amount: DecimalString }
  /** A network fee: the coins go, their cost stays on the rest (it costs what was spent). */
  | { readonly type: 'fee'; readonly assetId: string; readonly amount: DecimalString }
  /**
   * Coins turned into others without a sale (power up, a deposit for an interest-bearing token):
   * the cost of what went out moves to what came in, shared by their market value.
   */
  | {
      readonly type: 'convert';
      readonly out: readonly { readonly assetId: string; readonly amount: DecimalString }[];
      readonly in: readonly {
        readonly assetId: string;
        readonly amount: DecimalString;
        readonly weight: DecimalString | null;
      }[];
    };

export interface CostHolding {
  /** Coins the ledger holds (never below zero). */
  readonly amount: DecimalString;
  /** What they cost, in each unit. */
  readonly cost: Measures;
  /** Profit or loss realized by sales and swaps, in each unit. */
  readonly realized: Measures;
  /** Some coins came in without a known price (counted at zero cost), or left beyond what was held. */
  readonly partial: boolean;
}

const ZERO = decimal('0');
const AMOUNT_PLACES = 18;
const MONEY_PLACES = 12;

const isZero = (value: DecimalString): boolean => compareDecimals(value, ZERO) === 0;
const min = (a: DecimalString, b: DecimalString): DecimalString => (compareDecimals(a, b) <= 0 ? a : b);
const minus = (a: DecimalString, b: DecimalString): DecimalString => addDecimals(a, multiplyDecimals(b, decimal('-1')));

/** Applies `op` unit by unit; a unit missing on either side becomes null (unknown from then on). */
function combine(
  a: Measures,
  b: Measures,
  op: (x: DecimalString, y: DecimalString) => DecimalString,
): Record<string, DecimalString | null> {
  const units = new Set([...Object.keys(a), ...Object.keys(b)]);
  const out: Record<string, DecimalString | null> = {};
  for (const unit of units) {
    const x = a[unit];
    const y = b[unit];
    out[unit] =
      x === null || x === undefined || y === null || y === undefined ? null : roundDecimal(op(x, y), MONEY_PLACES);
  }
  return out;
}

function scale(values: Measures, factor: DecimalString): Record<string, DecimalString | null> {
  const out: Record<string, DecimalString | null> = {};
  for (const [unit, value] of Object.entries(values)) {
    out[unit] = value === null ? null : roundDecimal(multiplyDecimals(value, factor), MONEY_PLACES);
  }
  return out;
}

/** Share of `part` in `whole`, 0 when the whole is nothing. */
const fraction = (part: DecimalString, whole: DecimalString): DecimalString =>
  divideDecimals(part, whole, AMOUNT_PLACES) ?? ZERO;

export class CostLedger {
  readonly #units: readonly string[];
  readonly #holdings = new Map<string, CostHolding>();

  /** `units`: the units every value carries (`usd`, `eur`, `btc`). */
  constructor(units: readonly string[]) {
    this.#units = units;
  }

  #zero(): Record<string, DecimalString | null> {
    return Object.fromEntries(this.#units.map((u) => [u, ZERO]));
  }

  holding(assetId: string): CostHolding {
    return this.#holdings.get(assetId) ?? { amount: ZERO, cost: this.#zero(), realized: this.#zero(), partial: false };
  }

  holdings(): ReadonlyMap<string, CostHolding> {
    return this.#holdings;
  }

  apply(event: LedgerEvent): void {
    switch (event.type) {
      case 'acquire':
        this.#acquire(event.assetId, event.amount, event.value ?? this.#zero(), event.value === null);
        return;
      case 'dispose':
        this.#dispose(event.assetId, event.amount, event.value);
        return;
      case 'remove':
        this.#take(event.assetId, event.amount);
        return;
      case 'fee':
        this.#fee(event.assetId, event.amount);
        return;
      case 'convert':
        this.#convert(event);
        return;
    }
  }

  #acquire(assetId: string, amount: DecimalString, value: Measures, unknown: boolean): void {
    const h = this.holding(assetId);
    this.#holdings.set(assetId, {
      amount: roundDecimal(addDecimals(h.amount, amount), AMOUNT_PLACES),
      cost: combine(h.cost, value, addDecimals),
      realized: h.realized,
      partial: h.partial || unknown,
    });
  }

  /** Takes up to `amount` out at the average cost; returns their cost and the share of `amount` there was. */
  #take(assetId: string, amount: DecimalString): { cost: Measures; share: DecimalString } {
    const h = this.holding(assetId);
    const taken = min(amount, h.amount);
    const share = fraction(taken, amount);
    const cost = scale(h.cost, fraction(taken, h.amount));
    const beyond = compareDecimals(amount, h.amount) > 0;
    this.#holdings.set(assetId, {
      amount: roundDecimal(minus(h.amount, taken), AMOUNT_PLACES),
      cost: combine(h.cost, cost, minus),
      realized: h.realized,
      // More went out than the ledger held: some history is missing.
      partial: h.partial || beyond,
    });
    return { cost, share };
  }

  #dispose(assetId: string, amount: DecimalString, value: Measures | null): void {
    const { cost, share } = this.#take(assetId, amount);
    const h = this.holding(assetId);
    if (value === null) {
      this.#holdings.set(assetId, { ...h, partial: true });
      return;
    }
    // Only the coins the ledger held realize: proceeds of the rest have no known cost.
    const proceeds = scale(value, share);
    this.#holdings.set(assetId, { ...h, realized: combine(h.realized, combine(proceeds, cost, minus), addDecimals) });
  }

  #fee(assetId: string, amount: DecimalString): void {
    const h = this.holding(assetId);
    const left = compareDecimals(amount, h.amount) >= 0 ? ZERO : roundDecimal(minus(h.amount, amount), AMOUNT_PLACES);
    if (isZero(left)) {
      // Nothing left to carry the cost: it is lost.
      this.#holdings.set(assetId, {
        amount: ZERO,
        cost: this.#zero(),
        realized: combine(h.realized, h.cost, minus),
        partial: h.partial,
      });
      return;
    }
    this.#holdings.set(assetId, { ...h, amount: left });
  }

  #convert(event: Extract<LedgerEvent, { type: 'convert' }>): void {
    let cost: Measures = this.#zero();
    for (const out of event.out) cost = combine(cost, this.#take(out.assetId, out.amount).cost, addDecimals);
    const weights = event.in.map((i) => i.weight ?? ZERO);
    const total = weights.reduce((sum, w) => addDecimals(sum, w), ZERO);
    for (const [index, item] of event.in.entries()) {
      // By market value; equal parts when no value is known.
      const share = isZero(total)
        ? fraction(decimal('1'), decimal(String(event.in.length)))
        : fraction(weights[index] ?? ZERO, total);
      this.#acquire(item.assetId, item.amount, scale(cost, share), false);
    }
  }
}
