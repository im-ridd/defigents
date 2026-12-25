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

/**
 * Orders and cancels as Pacifica writes them (Agents 8-4), for the signer: an operation type and its
 * data. The venue takes one order at a time; only an entry carries its take profit and stop with it.
 * Our order ids are its client ids as they are: both are UUIDs.
 */

export const PACIFICA_FEATURES: VenueFeatures = {
  postOnly: true,
  reduceOnly: true,
  triggers: true,
  trailing: false,
  twap: false,
  clientIds: true,
  scheduledCancel: false,
  subAccounts: false,
  tradingKeys: true,
  testnet: true,
  // A stop that triggers ends, and a market order with an id of its own takes its place.
  stableIds: false,
  // Not seen yet that the exits sent with an entry go when its position is closed by hand.
  endsExits: false,
  provenLookup: false,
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

/** An exit on its own, for a part of the position or for all of it. */
function standaloneExit({ orderId, intent, instrument }: VenueOrderRequest, type: Trigger): PacificaAction {
  if (!intent.reduceOnly) throw unsupported('a take profit or a stop only closes a position');
  const at = { symbol: instrument.symbol, side: sideOf(intent.side) };
  const exit = exitOf(orderId, type, intent.size);
  // The venue makes a plain stop only as a stop loss: a take profit is set on the position.
  return type.trigger === 'stop'
    ? { type: 'create_stop_order', data: { ...at, reduce_only: true, stop_order: exit } }
    : { type: 'set_position_tpsl', data: { ...at, take_profit: exit } };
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

function actionOf(request: VenueOrderRequest, exits: readonly VenueOrderRequest[]): PacificaAction {
  const { type } = request.intent;
  if (type.kind === 'limit' || type.kind === 'market') return placed(request, type, exits);
  if (type.kind === 'trigger' && exits.length === 0) return standaloneExit(request, type);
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

/** One order each, by our id; exits that wait for their price have a cancel of their own. */
export function cancelActionsOf(cancels: readonly VenueCancelRequest[]): OrderAction[] {
  if (cancels.length === 0) throw unsupported('no order to cancel');
  return cancels.map(({ instrument, orderId, kind }) => ({
    action: {
      type: kind === 'trigger' ? 'cancel_stop_order' : 'cancel_order',
      data: { symbol: instrument.symbol, client_order_id: orderId },
    },
    orderIds: [orderId],
  }));
}
