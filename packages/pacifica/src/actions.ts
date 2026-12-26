import {
  chooseExecution,
  compareDecimals,
  PACIFICA,
  VenueRefusedError,
  type DecimalString,
  type OrderSide,
  type OrderType,
  type VenueCancelRequest,
  type VenueFeatures,
  type VenueOrderRequest,
} from '@defigents/core';
import { z } from 'zod';

/**
 * Orders and cancels as Pacifica writes them (Agents 8-4), for the signer: an operation type and its
 * data. The venue takes one order at a time; only an entry carries its take profit and stop with it.
 * Our order ids are its client ids as they are: both are UUIDs.
 */

export const PACIFICA_FEATURES: VenueFeatures = {
  postOnly: true,
  reduceOnly: true,
  triggers: true,
  trailing: { share: true },
  twap: false,
  clientIds: true,
  scheduledCancel: false,
  subAccounts: false,
  tradingKeys: true,
  testnet: true,
  // A stop that triggers ends, and a market order with an id of its own takes its place.
  stableIds: false,
  // Its stops go with their position, but not surely a take profit of ours, which is a limit order.
  endsExits: false,
  // Seen on 2026-12-25 with real orders of every kind sent from here.
  provenLookup: true,
  sureStops: true,
  stopMovesPerHour: null,
  exactSizes: true,
};

export interface PacificaAction {
  readonly type: string;
  readonly data: Readonly<Record<string, unknown>>;
}

/** An action and the orders of ours it is about, in the order the outcomes are given. */
export interface OrderAction {
  readonly action: PacificaAction;
  readonly orderIds: readonly string[];
}

const TIF = { gtc: 'GTC', ioc: 'IOC', 'post-only': 'ALO' } as const;

type Trigger = Extract<OrderType, { kind: 'trigger' }>;
type Trailing = Extract<OrderType, { kind: 'trailing' }>;
type Placed = Extract<OrderType, { kind: 'limit' | 'market' }>;

export function unsupported(message: string): VenueRefusedError {
  return new VenueRefusedError('unsupported', message);
}

const sideOf = (side: OrderSide): 'bid' | 'ask' => (side === 'buy' ? 'bid' : 'ask');

function checked(request: VenueOrderRequest): void {
  const { intent, instrument } = request;
  if (instrument.venue !== PACIFICA || instrument.kind !== 'perp') {
    throw unsupported(`not a Pacifica perp market: ${instrument.market}`);
  }
  if (intent.market !== instrument.market) throw unsupported('the order and its market do not match');
  if (chooseExecution(intent.type, intent.reduceOnly, PACIFICA_FEATURES) !== 'native') {
    throw unsupported(`${intent.type.kind} is not held by Pacifica`);
  }
}

/**
 * An exit that waits for its price: once the mark crosses it, a market order. The worst price of our
 * order stays with us: a stop with a limit may not close at all.
 */
function exitOf(orderId: string, type: Trigger, amount?: DecimalString): Record<string, unknown> {
  return {
    stop_price: type.triggerPrice,
    client_order_id: orderId,
    trigger_price_type: 'mark_price',
    ...(amount === undefined ? {} : { amount }),
  };
}

/** A take profit sent on its own: the venue knows it as a plain order. */
const isTakeProfit = (type: OrderType): boolean => type.kind === 'trigger' && type.trigger === 'take-profit';

/**
 * An exit on its own, for a part of the position or for all of it. The venue makes a plain stop only
 * as a stop loss, and a take profit set on the position (`set_position_tpsl`) loses our client id: it
 * could be neither found nor cancelled. So it is a limit order at its price that can only close.
 */
function standaloneExit(request: VenueOrderRequest, type: Trigger): PacificaAction {
  const { orderId, intent, instrument } = request;
  if (!intent.reduceOnly) throw unsupported('a take profit or a stop only closes a position');
  if (isTakeProfit(type)) return placed(request, { kind: 'limit', price: type.triggerPrice, timeInForce: 'gtc' }, []);
  return {
    type: 'create_stop_order',
    data: {
      symbol: instrument.symbol,
      side: sideOf(intent.side),
      reduce_only: true,
      stop_order: exitOf(orderId, type, intent.size),
    },
  };
}

/** A take profit and a stop as fields of their entry: they close all of it, and one of each at most. */
function attached(entry: VenueOrderRequest, exits: readonly VenueOrderRequest[]): Record<string, unknown> {
  const fields: Record<string, unknown> = {};
  for (const { orderId, parentId, intent } of exits) {
    const { type, reduceOnly, size, side } = intent;
    if (parentId !== entry.orderId || !reduceOnly || type.kind !== 'trigger' || side === entry.intent.side) {
      throw unsupported('take profits and stops go after their entry, as reduce-only triggers');
    }
    if (compareDecimals(size, entry.intent.size) !== 0) {
      throw unsupported('a take profit or a stop sent with its entry closes all of it');
    }
    const field = type.trigger === 'stop' ? 'stop_loss' : 'take_profit';
    if (field in fields) throw unsupported('an entry takes one take profit and one stop with it');
    fields[field] = exitOf(orderId, type);
  }
  return fields;
}

/** A market order is an immediate limit order at the worst price: the venue's own has no price of ours. */
function placed(request: VenueOrderRequest, type: Placed, exits: readonly VenueOrderRequest[]): PacificaAction {
  const { orderId, instrument, intent } = request;
  return {
    type: 'create_order',
    data: {
      symbol: instrument.symbol,
      side: sideOf(intent.side),
      price: type.kind === 'market' ? type.worstPrice : type.price,
      amount: intent.size,
      tif: type.kind === 'market' ? 'IOC' : TIF[type.timeInForce],
      reduce_only: intent.reduceOnly,
      client_order_id: orderId,
      ...attached(request, exits),
    },
  };
}

/** As far as our own stops may fill past their price. */
const TRAILING_SLIPPAGE_PERCENT = '5';

/**
 * The venue's own trailing stop (ADR 0058), one of its strategies: for our coins, following the mark,
 * and tied to the position so that it ends with it. It takes no id of ours.
 */
function trailingOf(request: VenueOrderRequest, { distance, activationPrice }: Trailing): PacificaAction {
  const { intent, instrument, positionId, parentId } = request;
  if (!intent.reduceOnly || parentId !== undefined) throw unsupported('a trailing stop only closes a position');
  return {
    type: 'create_order_strategy',
    data: {
      strategy_type: 'trailing_stop',
      params: {
        symbol: instrument.symbol,
        side: sideOf(intent.side),
        direction: 'exit',
        size_mode: 'defined',
        amount: intent.size,
        ...(distance.unit === 'bps' ? { trail_bps: distance.value } : { trail_value: distance.value }),
        trigger_price_type: 'mark',
        child_order_type: 'market',
        ...(activationPrice === null ? {} : { activation_price: activationPrice }),
        reduce_only: true,
        slippage_percent: TRAILING_SLIPPAGE_PERCENT,
        ...(positionId === undefined ? {} : { purpose: 'position_exit', position_id: positionId }),
      },
    },
  };
}

function actionOf(request: VenueOrderRequest, exits: readonly VenueOrderRequest[]): PacificaAction {
  const { type } = request.intent;
  if (type.kind === 'limit' || type.kind === 'market') return placed(request, type, exits);
  if (type.kind === 'trigger' && exits.length === 0) return standaloneExit(request, type);
  if (type.kind === 'trailing' && exits.length === 0) return trailingOf(request, type);
  throw unsupported('take profits and stops go after their entry, as reduce-only triggers');
}

/** One action for an entry with its exits; one each for orders that stand on their own. */
export function orderActionsOf(orders: readonly VenueOrderRequest[]): OrderAction[] {
  const [first, ...rest] = orders;
  if (first === undefined) throw unsupported('no order to place');
  for (const order of orders) checked(order);
  if (orders.some((o) => o.parentId !== undefined)) {
    if (first.parentId !== undefined) throw unsupported('take profits and stops go after their entry');
    return [{ action: actionOf(first, rest), orderIds: orders.map((o) => o.orderId) }];
  }
  return orders.map((order) => ({ action: actionOf(order, []), orderIds: [order.orderId] }));
}

/** The venue keeps the exits that wait for their price apart; a take profit on its own is not one of them. */
const isStopOrder = ({ type, withEntry }: VenueCancelRequest): boolean =>
  type.kind === 'trigger' && (withEntry || !isTakeProfit(type));

/** A trailing stop is a strategy, whose id is a UUID, until it fires and an order takes its place. */
export const isStrategyId = (venueOrderId: string): boolean => z.uuid().safeParse(venueOrderId).success;

/**
 * One order each, by our id; exits that wait for their price have a cancel of their own. A trailing
 * stop goes by the venue's: one it gave none yet waits for the next round.
 */
export function cancelActionsOf(cancels: readonly VenueCancelRequest[]): OrderAction[] {
  if (cancels.length === 0) throw unsupported('no order to cancel');
  return cancels.flatMap((cancel): OrderAction[] => {
    const { instrument, orderId, type, venueOrderId } = cancel;
    const orderIds = [orderId];
    if (type.kind === 'trailing') {
      if (!venueOrderId || !isStrategyId(venueOrderId)) return [];
      return [{ action: { type: 'cancel_order_strategy', data: { strategy_id: venueOrderId } }, orderIds }];
    }
    const data = { symbol: instrument.symbol, client_order_id: orderId };
    return [{ action: { type: isStopOrder(cancel) ? 'cancel_stop_order' : 'cancel_order', data }, orderIds }];
  });
}
