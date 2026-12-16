import { InvalidAmountError } from '../errors.ts';
import { decimal, type DecimalString } from '../decimal.ts';
import { addDecimals, compareDecimals, multiplyDecimals, negateDecimal, subtractDecimals } from '../decimal-math.ts';
import { isValidPrice, isValidSize, notionalOf, type Instrument } from './instrument.ts';
import type { OrderIntent } from './order.ts';

/**
 * The risk engine between intent and order (ADR 0042), as pure checks: the engine gathers the
 * figures, these say yes or why not. A refusal is an event to record, not an error. Reducing risk is
 * always allowed: a reduce-only intent is only checked for really reducing.
 */

export interface RiskLimits {
  /** Largest value of one order, in the quote currency. */
  readonly maxOrderNotional: DecimalString;
  /** Largest value held in one market after the order. */
  readonly maxMarketExposure: DecimalString;
  /** Leverage of the whole account after the order (the venue's cap on the market also holds). */
  readonly maxLeverage: number;
  /** Losses that stop new risk: of today, and since the start (positive figures). */
  readonly maxDailyLoss: DecimalString;
  readonly maxTotalLoss: DecimalString;
  readonly maxOrdersPerMinute: number;
  /** How far from the mark a price may be on the side that costs (a buy above, a sell below). */
  readonly priceBandBps: number;
  /** A mark older than this is stale: no new risk on it. */
  readonly maxDataAgeMs: number;
  /** Closest the liquidation price may be to the mark after the order. */
  readonly minLiquidationDistanceBps: number;
}

export interface RiskContext {
  readonly now: Date;
  readonly instrument: Instrument;
  readonly mark: { readonly price: DecimalString; readonly at: Date } | null;
  /** Signed size held in this market, with the entries already on their way. */
  readonly position: DecimalString;
  /** Value held in all markets of the account, at the mark. */
  readonly accountExposure: DecimalString;
  readonly equity: DecimalString;
  /** Results (signed) of today and since the start. */
  readonly resultToday: DecimalString;
  readonly resultTotal: DecimalString;
  readonly ordersLastMinute: number;
  /** The venue's estimate of the liquidation price after the order, when there is one. */
  readonly liquidationAfter: DecimalString | null;
}

export type RiskRefusal =
  | 'invalid-size'
  | 'invalid-price'
  | 'not-reducing'
  | 'no-price'
  | 'stale-data'
  | 'below-min-notional'
  | 'order-too-large'
  | 'market-exposure'
  | 'leverage'
  | 'daily-loss'
  | 'total-loss'
  | 'order-rate'
  | 'price-band'
  | 'near-liquidation';

/** What each refusal means, for the user: the order's reason and its alert. */
export const RISK_REFUSAL_TEXT: Readonly<Record<RiskRefusal, string>> = {
  'invalid-size': 'the size does not fit the lot of this market',
  'invalid-price': 'the price does not fit the tick of this market',
  'not-reducing': 'a reduce-only order has to make the position smaller',
  'no-price': 'there is no price for this market right now',
  'stale-data': 'the price is out of date, try again in a moment',
  'below-min-notional': 'the order is below the minimum value of this market',
  'order-too-large': 'the order is above the largest value allowed for one order',
  'market-exposure': 'the position would be above the largest value allowed in one market',
  leverage: 'the account has not enough margin for this order: make it smaller or add funds',
  'daily-loss': "today's loss limit is reached",
  'total-loss': 'the total loss limit is reached',
  'order-rate': 'too many orders in the last minute',
  'price-band': 'the price is too far from the market',
  'near-liquidation': 'the order would bring the account too close to liquidation',
};

/** The refusals in words, in one sentence. */
export function riskRefusalText(refusals: readonly RiskRefusal[]): string {
  return refusals.map((r) => RISK_REFUSAL_TEXT[r]).join('; ');
}

const ZERO = decimal('0');
const BPS = decimal('10000');

function bps(value: number): DecimalString {
  if (!Number.isInteger(value) || value < 0)
    throw new InvalidAmountError(`basis points must be a whole number: ${value}`);
  return decimal(String(value));
}

/** `price × (1 ± bps / 10000)`, exact. */
export function shiftedByBps(price: DecimalString, points: number, direction: 1 | -1): DecimalString {
  const factor = direction > 0 ? addDecimals(BPS, bps(points)) : subtractDecimals(BPS, bps(points));
  return multiplyDecimals(price, multiplyDecimals(factor, decimal('0.0001')));
}

/** The price the order would trade at, at worst; the mark for orders that follow it. */
function orderPrice(intent: OrderIntent, mark: DecimalString | undefined): DecimalString | undefined {
  switch (intent.type.kind) {
    case 'limit':
      return intent.type.price;
    case 'market':
    case 'trigger':
      return intent.type.worstPrice;
    case 'trailing':
    case 'breakeven':
    case 'time-exit':
    case 'twap':
      return mark;
  }
}

function signedSize(intent: OrderIntent): DecimalString {
  return intent.side === 'buy' ? intent.size : negateDecimal(intent.size);
}

function reduces(intent: OrderIntent, position: DecimalString): boolean {
  const held = compareDecimals(position, ZERO);
  if (held === 0 || held === compareDecimals(signedSize(intent), ZERO)) return false;
  const open = held > 0 ? position : negateDecimal(position);
  return compareDecimals(intent.size, open) <= 0;
}

/** The order's price is not worse than the band allows around its reference. */
function inBand(intent: OrderIntent, price: DecimalString, mark: DecimalString, band: number): boolean {
  const reference = intent.type.kind === 'trigger' ? intent.type.triggerPrice : mark;
  if (intent.side === 'buy') return compareDecimals(price, shiftedByBps(reference, band, 1)) <= 0;
  return compareDecimals(price, shiftedByBps(reference, band, -1)) >= 0;
}

function lossRefusals(context: RiskContext, limits: RiskLimits): RiskRefusal[] {
  const refusals: RiskRefusal[] = [];
  if (compareDecimals(context.resultToday, negateDecimal(limits.maxDailyLoss)) <= 0) refusals.push('daily-loss');
  if (compareDecimals(context.resultTotal, negateDecimal(limits.maxTotalLoss)) <= 0) refusals.push('total-loss');
  if (context.ordersLastMinute >= limits.maxOrdersPerMinute) refusals.push('order-rate');
  return refusals;
}

function sizeRefusals(
  intent: OrderIntent,
  context: RiskContext,
  limits: RiskLimits,
  price: DecimalString,
): RiskRefusal[] {
  const refusals: RiskRefusal[] = [];
  const notional = notionalOf(intent.size, price);
  if (compareDecimals(notional, context.instrument.minNotional) < 0) refusals.push('below-min-notional');
  if (compareDecimals(notional, limits.maxOrderNotional) > 0) refusals.push('order-too-large');
  const after = addDecimals(context.position, signedSize(intent));
  const held = notionalOf(compareDecimals(after, ZERO) < 0 ? negateDecimal(after) : after, price);
  if (compareDecimals(held, limits.maxMarketExposure) > 0) refusals.push('market-exposure');
  const leverage = Math.min(limits.maxLeverage, context.instrument.maxLeverage);
  const ceiling = multiplyDecimals(context.equity, decimal(String(leverage)));
  if (compareDecimals(addDecimals(context.accountExposure, notional), ceiling) > 0) refusals.push('leverage');
  return refusals;
}

function nearLiquidation(context: RiskContext, mark: DecimalString, limits: RiskLimits): boolean {
  if (context.liquidationAfter === null) return false;
  const gap = subtractDecimals(mark, context.liquidationAfter);
  const distance = compareDecimals(gap, ZERO) < 0 ? negateDecimal(gap) : gap;
  return (
    compareDecimals(multiplyDecimals(distance, BPS), multiplyDecimals(mark, bps(limits.minLiquidationDistanceBps))) < 0
  );
}

function shapeRefusals(intent: OrderIntent, instrument: Instrument): RiskRefusal[] {
  const refusals: RiskRefusal[] = [];
  if (!isValidSize(instrument, intent.size)) refusals.push('invalid-size');
  if (pricesOf(intent).some((price) => !isValidPrice(instrument, price))) refusals.push('invalid-price');
  return refusals;
}

/** The prices the order carries to the venue. */
function pricesOf(intent: OrderIntent): readonly DecimalString[] {
  switch (intent.type.kind) {
    case 'limit':
      return [intent.type.price];
    case 'market':
      return [intent.type.worstPrice];
    case 'trigger':
      return [intent.type.triggerPrice, intent.type.worstPrice];
    case 'trailing':
      return intent.type.activationPrice === null ? [] : [intent.type.activationPrice];
    case 'breakeven':
    case 'time-exit':
    case 'twap':
      return [];
  }
}

/** Why the intent may not become an order; empty when it may. */
export function riskRefusals(intent: OrderIntent, context: RiskContext, limits: RiskLimits): readonly RiskRefusal[] {
  const shape = shapeRefusals(intent, context.instrument);
  if (intent.reduceOnly) return reduces(intent, context.position) ? shape : [...shape, 'not-reducing'];
  const mark = context.mark;
  if (mark === null) return [...shape, 'no-price'];
  if (context.now.getTime() - mark.at.getTime() > limits.maxDataAgeMs) return [...shape, 'stale-data'];
  const refusals = [...shape, ...lossRefusals(context, limits)];
  const price = orderPrice(intent, mark.price) ?? mark.price;
  refusals.push(...sizeRefusals(intent, context, limits, price));
  if (!inBand(intent, price, mark.price, limits.priceBandBps)) refusals.push('price-band');
  if (nearLiquidation(context, mark.price, limits)) refusals.push('near-liquidation');
  return refusals;
}
