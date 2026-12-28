import {
  ARCH,
  chooseExecution,
  compareDecimals,
  decimal,
  divideDecimals,
  multiplyDecimals,
  notionalOf,
  VenueRefusedError,
  type OrderIntent,
  type VenueCancelRequest,
  type VenueFeatures,
  type VenueOrderRequest,
} from '@defigents/core';
import { parseMarketRef } from './markets.ts';
import { lotPrice, lotsOf, usdUnits } from './units.ts';

/** Orders and cancels as the signer takes them for Arch (ADR 0060): in lots, and prices of one lot. */

export const ARCH_FEATURES: VenueFeatures = {
  postOnly: false,
  reduceOnly: true,
  triggers: true,
  trailing: null,
  twap: false,
  // Not ids of ours: the numbers the signer picks, known before an order is sent.
  clientIds: true,
  scheduledCancel: false,
  subAccounts: false,
  tradingKeys: true,
  testnet: false,
  // An exit signed with its entry gets an id of its own when the entry fills.
  stableIds: false,
  // An order that only closes ends when nothing is left to close.
  endsExits: true,
  // Real orders are found again by their number (2026-12-28), but none was yet sent without an answer; and
  // a resting order is signed for months: one that arrives late is still good, so "not found" is not proof.
  provenLookup: false,
  // A stop whose price came waits while the price is worse than its limit.
  sureStops: false,
  // An account may hold 5,000 numbers of orders not expired yet, those cancelled too.
  stopMovesPerHour: 30,
  exactSizes: true,
};

export interface ArchAction {
  readonly type: string;
  readonly [field: string]: unknown;
}

/** An action and the orders of ours it is about, in the order the outcomes are given. */
export interface OrderAction {
  readonly action: ArchAction;
  readonly orderIds: readonly string[];
}

const DAY_MS = 86_400_000;
/** The signer allows an order at market a minute, by its own clock. */
const MARKET_LIFE_MS = 50_000;
/** The exchange keeps an order 120 days at most. */
const RESTING_LIFE_MS = 119 * DAY_MS;
/** A stop the engine moves and puts back: its number is free again after this. */
const RENEWABLE_LIFE_MS = 7 * DAY_MS;

const MARGIN_PLACES = 12;
/**
 * Of the value at the worst price, besides its share as margin: for the fee, and for a sale at market,
 * whose real price is up to 1% above its worst one.
 */
const FEE_ROOM = decimal('1.002');
const SALE_ROOM = decimal('1.015');

export function unsupported(message: string): VenueRefusedError {
  return new VenueRefusedError('unsupported', message);
}

/** The market's number and lots, once the order is one Arch can hold. */
function marketFor({ instrument, intent }: VenueOrderRequest) {
  const market = parseMarketRef(instrument.venueRef);
  if (instrument.venue !== ARCH || instrument.kind !== 'perp' || market === undefined) {
    throw unsupported(`not a perp market of Arch: ${instrument.market}`);
  }
  if (intent.market !== instrument.market) throw unsupported('the order and its market do not match');
  const { type, reduceOnly } = intent;
  const native = chooseExecution(type, reduceOnly, ARCH_FEATURES) === 'native';
  if (!native || (type.kind === 'limit' && type.timeInForce !== 'gtc')) {
    throw unsupported(`${type.kind === 'limit' ? type.timeInForce : type.kind} is not held by Arch`);
  }
  return market;
}

function priceIn(price: Parameters<typeof lotPrice>[0], lotsPerCoin: bigint): number {
  const written = lotPrice(price, lotsPerCoin);
  if (written === undefined) throw unsupported(`Arch cannot write the price ${price}`);
  return written;
}

/** Whether the exit's price is above the market's: a take profit of a long, or a stop of a short. */
const triggersAbove = (trigger: 'take-profit' | 'stop', side: OrderIntent['side']): boolean =>
  (trigger === 'take-profit') === (side === 'sell');

function kindOf({ type, side }: OrderIntent, lotsPerCoin: bigint) {
  switch (type.kind) {
    case 'market':
      return { kind: { type: 'market' }, worst: type.worstPrice };
    case 'limit':
      return { kind: { type: 'limit' }, worst: type.price };
    case 'trigger': {
      const trigger = priceIn(type.triggerPrice, lotsPerCoin);
      const above = triggersAbove(type.trigger, side);
      return { kind: { type: 'trigger', trigger_price: trigger, above }, worst: type.worstPrice };
    }
    case 'trailing':
    case 'breakeven':
    case 'time-exit':
    case 'twap':
      throw unsupported(`${type.kind} is not held by Arch`);
  }
}

/** What an entry sets aside for its position, in millionths of a dollar: never more leverage than asked. */
function marginOf({ intent, instrument, leverage }: VenueOrderRequest, worst: OrderIntent['size']): number {
  if (leverage === null || leverage === undefined) throw unsupported('an order that opens needs its leverage on Arch');
  if (!Number.isInteger(leverage) || leverage < 1 || leverage > instrument.maxLeverage) {
    throw unsupported(`leverage ${String(leverage)} is not allowed on ${instrument.symbol}`);
  }
  const room = intent.type.kind === 'market' && intent.side === 'sell' ? SALE_ROOM : FEE_ROOM;
  const value = multiplyDecimals(notionalOf(intent.size, worst), room);
  const margin = divideDecimals(value, decimal(String(leverage)), MARGIN_PLACES) ?? value;
  return Number(usdUnits(margin, 'up'));
}

function lifeOf({ intent, renewable }: VenueOrderRequest): number {
  if (intent.type.kind === 'market') return MARKET_LIFE_MS;
  return renewable === true ? RENEWABLE_LIFE_MS : RESTING_LIFE_MS;
}

function fieldsOf(request: VenueOrderRequest, now: Date) {
  const { market, lotsPerCoin } = marketFor(request);
  const { intent } = request;
  const lots = lotsOf(intent.size, lotsPerCoin);
  if (lots === undefined) throw unsupported(`Arch cannot write the size ${intent.size}`);
  if (intent.type.kind === 'trigger' && !intent.reduceOnly) {
    throw unsupported('a take profit or a stop only closes a position');
  }
  const { kind, worst } = kindOf(intent, lotsPerCoin);
  return {
    market,
    lots_per_unit: Number(lotsPerCoin),
    side: intent.side,
    lots,
    kind,
    limit_price: priceIn(worst, lotsPerCoin),
    isolated_margin: intent.reduceOnly ? 0 : marginOf(request, worst),
    expires_at_ms: now.getTime() + lifeOf(request),
  };
}

/** A take profit and a stop as prices of their limit order: for all of it, and one of each at most. */
function exitPrices(entry: VenueOrderRequest, exits: readonly VenueOrderRequest[]) {
  const { lotsPerCoin } = marketFor(entry);
  const prices = { take_profit: 0, stop_loss: 0 };
  for (const { orderId, parentId, intent } of exits) {
    const { type, reduceOnly, side, size } = intent;
    if (parentId !== entry.orderId || !reduceOnly || type.kind !== 'trigger' || side === entry.intent.side) {
      throw unsupported('take profits and stops go after their entry, as reduce-only triggers');
    }
    if (compareDecimals(size, entry.intent.size) !== 0) {
      throw unsupported('a take profit or a stop sent with its entry closes all of it');
    }
    const field = type.trigger === 'stop' ? 'stop_loss' : 'take_profit';
    if (prices[field] !== 0) throw unsupported(`an entry takes one take profit and one stop with it: ${orderId}`);
    prices[field] = priceIn(type.triggerPrice, lotsPerCoin);
  }
  return prices;
}

/** The order their ids are told in once signed (`sentIdsOf`). */
const takeProfitFirst = (exits: readonly VenueOrderRequest[]): VenueOrderRequest[] => {
  const isStop = ({ intent: { type } }: VenueOrderRequest): boolean =>
    type.kind === 'trigger' && type.trigger === 'stop';
  return [...exits.filter((o) => !isStop(o)), ...exits.filter(isStop)];
};

function withExits(entry: VenueOrderRequest, exits: readonly VenueOrderRequest[], now: Date): OrderAction {
  if (entry.parentId !== undefined) throw unsupported('take profits and stops go after their entry');
  if (entry.intent.type.kind !== 'limit' || entry.intent.reduceOnly) {
    throw unsupported('only a limit order that opens takes its exits with it on Arch');
  }
  const action = { type: 'arch-order-with-exits', ...fieldsOf(entry, now), ...exitPrices(entry, exits) };
  return { action, orderIds: [entry, ...takeProfitFirst(exits)].map((o) => o.orderId) };
}

/** One action for a limit order with its exits; one each for orders that stand on their own. */
export function orderActionsOf(orders: readonly VenueOrderRequest[], now: Date): OrderAction[] {
  const [first, ...rest] = orders;
  if (first === undefined) throw unsupported('no order to place');
  if (orders.some((o) => o.parentId !== undefined)) return [withExits(first, rest, now)];
  return orders.map((order) => ({
    action: { type: 'arch-order', ...fieldsOf(order, now), reduce_only: order.intent.reduceOnly },
    orderIds: [order.orderId],
  }));
}

const EXCHANGE_ID = /^[1-9]\d{0,15}$/;

/**
 * By the id of the exchange. An order it has not answered for yet, or an exit that still waits for its
 * entry, has none: it is left for a later round.
 */
export function cancelActionsOf(cancels: readonly VenueCancelRequest[]): OrderAction[] {
  if (cancels.length === 0) throw unsupported('no order to cancel');
  return cancels.flatMap(({ orderId, venueOrderId }) =>
    venueOrderId && EXCHANGE_ID.test(venueOrderId)
      ? [{ action: { type: 'arch-cancel', order_id: Number(venueOrderId) }, orderIds: [orderId] }]
      : [],
  );
}
