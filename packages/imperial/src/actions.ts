import {
  chooseExecution,
  compareDecimals,
  IMPERIAL,
  VenueRefusedError,
  type OrderType,
  type VenueCancelRequest,
  type VenueFeatures,
  type VenueOrderRequest,
} from '@defigents/core';
import { z } from 'zod';
import { Decimal } from './reader.ts';

/**
 * Orders and cancels as the signer judges them (ADR 0057). Imperial takes none signed: these are
 * ours, and `requests.ts` writes Imperial's own requests from what the signer allowed. Exits sent with
 * an entry close all it opens; exits and closes of a position held may be for a part of it.
 */

export const IMPERIAL_FEATURES: VenueFeatures = {
  postOnly: false,
  reduceOnly: true,
  triggers: true,
  // The distance is an amount in dollars, the same however far the price goes.
  trailing: { share: false },
  twap: false,
  clientIds: false,
  scheduledCancel: false,
  subAccounts: false,
  tradingKeys: true,
  testnet: false,
  // A market order is known by the transaction that did it, which may not be the one answered.
  stableIds: false,
  // Not seen yet: the engine cancels what is left.
  endsExits: false,
  // Until a real order sent from here was found again (ADR 0057).
  provenLookup: false,
  // One that finds no price in time is taken off, and leaves the position as it was.
  sureStops: false,
  // It takes 50 resting orders an hour from a wallet: the others are for entries and exits.
  stopMovesPerHour: 40,
  // A market order goes in dollars: it takes no size in coins.
  exactSizes: false,
};

const side = z.enum(['buy', 'sell']);
const id = z.uuid();
const Entry = z.object({
  kind: z.enum(['market', 'limit']),
  id,
  side,
  size: Decimal,
  price: Decimal,
  leverage: z.number().int().min(1),
});
const Exit = z.object({
  kind: z.enum(['take-profit', 'stop']),
  id,
  side,
  size: Decimal,
  trigger: Decimal,
  price: Decimal,
});
const Trailing = z.object({ id, side, size: Decimal, distance: Decimal, activation: Decimal.nullable() });
const Close = z.object({ id, side, size: Decimal, price: Decimal });

export const ImperialAction = z.discriminatedUnion('type', [
  z.object({ type: z.literal('open'), symbol: z.string().min(1), entry: Entry, exits: z.array(Exit) }),
  z.object({ type: z.literal('protect'), symbol: z.string().min(1), exit: Exit }),
  z.object({ type: z.literal('trail'), symbol: z.string().min(1), trailing: Trailing }),
  z.object({ type: z.literal('close'), symbol: z.string().min(1), close: Close }),
  z.object({ type: z.literal('cancel'), symbol: z.string().min(1), id, order: z.string().min(32) }),
]);

export type ImperialAction = z.infer<typeof ImperialAction>;
export type ImperialEntry = z.infer<typeof Entry>;
export type ImperialExit = z.infer<typeof Exit>;
export type ImperialTrailing = z.infer<typeof Trailing>;
export type ImperialClose = z.infer<typeof Close>;

/** An action and the orders of ours it is about, in the order the outcomes are given. */
export interface OrderAction {
  readonly action: ImperialAction;
  readonly orderIds: readonly string[];
}

type Trigger = Extract<OrderType, { kind: 'trigger' }>;

export function unsupported(message: string): VenueRefusedError {
  return new VenueRefusedError('unsupported', message);
}

function checked({ intent, instrument }: VenueOrderRequest): void {
  if (instrument.venue !== IMPERIAL || instrument.kind !== 'perp') {
    throw unsupported(`not an Imperial perp market: ${instrument.market}`);
  }
  if (intent.market !== instrument.market) throw unsupported('the order and its market do not match');
  if (chooseExecution(intent.type, intent.reduceOnly, IMPERIAL_FEATURES) !== 'native') {
    throw unsupported(`${intent.type.kind} is not held by Imperial`);
  }
}

function exitOf({ orderId, intent }: VenueOrderRequest, type: Trigger): ImperialExit {
  if (!intent.reduceOnly) throw unsupported('a take profit or a stop only closes a position');
  return {
    kind: type.trigger,
    id: orderId,
    side: intent.side,
    size: intent.size,
    trigger: type.triggerPrice,
    price: type.worstPrice,
  };
}

/** A take profit and a stop that go with their entry: one of each at most, and all of it. */
function attached(entry: VenueOrderRequest, exits: readonly VenueOrderRequest[]): ImperialExit[] {
  const kinds = new Set<string>();
  return exits.map((exit) => {
    const { type, size, side: exitSide } = exit.intent;
    if (exit.parentId !== entry.orderId || type.kind !== 'trigger' || exitSide === entry.intent.side) {
      throw unsupported('take profits and stops go after their entry, as reduce-only triggers');
    }
    if (compareDecimals(size, entry.intent.size) !== 0) {
      throw unsupported('a take profit or a stop sent with its entry closes all of it');
    }
    if (kinds.has(type.trigger)) throw unsupported('an entry takes one take profit and one stop with it');
    kinds.add(type.trigger);
    return exitOf(exit, type);
  });
}

function openOf(request: VenueOrderRequest, exits: readonly VenueOrderRequest[]): ImperialAction {
  const { orderId, intent, instrument, leverage } = request;
  const { type, side: entrySide, size } = intent;
  if (type.kind !== 'limit' && type.kind !== 'market') throw unsupported('an entry is a market or a limit order');
  if (type.kind === 'limit' && type.timeInForce !== 'gtc') {
    throw unsupported('Imperial takes only limit orders that rest');
  }
  if (leverage === undefined || leverage === null) throw unsupported('an entry needs its leverage on Imperial');
  if (!Number.isInteger(leverage) || leverage < 1 || leverage > instrument.maxLeverage) {
    throw unsupported(`leverage ${String(leverage)} is not allowed on ${instrument.symbol}`);
  }
  return {
    type: 'open',
    symbol: instrument.symbol,
    entry: {
      kind: type.kind,
      id: orderId,
      side: entrySide,
      size,
      price: type.kind === 'limit' ? type.price : type.worstPrice,
      leverage,
    },
    exits: attached(request, exits),
  };
}

function aloneOf(request: VenueOrderRequest): ImperialAction {
  const { orderId, intent, instrument } = request;
  const { type } = intent;
  const { symbol } = instrument;
  if (!intent.reduceOnly) return openOf(request, []);
  if (type.kind === 'trigger') return { type: 'protect', symbol, exit: exitOf(request, type) };
  if (type.kind === 'trailing' && type.distance.unit === 'price') {
    const { distance, activationPrice: activation } = type;
    const trailing = { id: orderId, side: intent.side, size: intent.size, distance: distance.value, activation };
    return { type: 'trail', symbol, trailing };
  }
  if (type.kind === 'market') {
    return {
      type: 'close',
      symbol,
      close: { id: orderId, side: intent.side, size: intent.size, price: type.worstPrice },
    };
  }
  throw unsupported('Imperial has no closing limit orders: use a take profit at that price');
}

/** One action for an entry with its exits; one each for orders that stand on their own. */
export function orderActionsOf(orders: readonly VenueOrderRequest[]): OrderAction[] {
  const [first, ...rest] = orders;
  if (first === undefined) throw unsupported('no order to place');
  for (const order of orders) checked(order);
  if (orders.some((o) => o.parentId !== undefined)) {
    if (first.parentId !== undefined || first.intent.reduceOnly) {
      throw unsupported('take profits and stops go after their entry');
    }
    return [{ action: openOf(first, rest), orderIds: orders.map((o) => o.orderId) }];
  }
  return orders.map((order) => ({ action: aloneOf(order), orderIds: [order.orderId] }));
}

/** One order each, by its address: an order Imperial gave none yet waits for the next round. */
export function cancelActionsOf(cancels: readonly VenueCancelRequest[]): OrderAction[] {
  if (cancels.length === 0) throw unsupported('no order to cancel');
  return cancels.flatMap(({ instrument, orderId, venueOrderId }) =>
    venueOrderId === undefined || venueOrderId === null
      ? []
      : [
          {
            action: { type: 'cancel', symbol: instrument.symbol, id: orderId, order: venueOrderId } as const,
            orderIds: [orderId],
          },
        ],
  );
}
