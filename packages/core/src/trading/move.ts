import { decimal, type DecimalString } from '../decimal.ts';
import { compareDecimals, subtractDecimals } from '../decimal-math.ts';
import {
  checkExitPrice,
  DEFAULT_TICKET_OPTIONS,
  InvalidOrderError,
  opposite,
  triggerIntent,
  type TicketExit,
  type TicketOptions,
} from './exit-plan.ts';
import { notionalOf, roundSize, type Instrument } from './instrument.ts';
import { isFinalStatus, type Order, type OrderIntent, type OrderType } from './order.ts';
import { limitPriceOf, type OpenPosition, type Ticket } from './ticket.ts';

/**
 * Another price for an order that waits on the venue (Agents 8-4d, ADR 0053): a new order takes the
 * place of the old one. A stop goes on before the one it replaces is taken off, so the position is
 * never without one; anything else goes once the old one is over, so the same coins are never bought
 * or sold twice. Pure: the API builds the new order, the engine follows the two.
 */

const ZERO = decimal('0');

type Waiting = Pick<Order, 'intent' | 'filled'>;

const leftOf = ({ intent, filled }: Waiting): DecimalString => subtractDecimals(intent.size, filled);

function isMoved(from: DecimalString, to: DecimalString): void {
  if (compareDecimals(from, to) === 0) throw new InvalidOrderError('This is its price already');
}

/** The same exit at another price, for what it still has to close and no more than is held. */
function repriced(
  instrument: Instrument,
  mark: DecimalString,
  intent: OrderIntent,
  size: DecimalString,
  price: DecimalString,
  options: TicketOptions,
): OrderIntent {
  const { type, side, venue, market, bot } = intent;
  if (type.kind === 'limit') {
    const limit = limitPriceOf(instrument, price, side);
    isMoved(type.price, limit);
    return { ...intent, size, type: { ...type, price: limit } };
  }
  if (type.kind !== 'trigger') throw new InvalidOrderError('Only limit orders, take profits and stops change price');
  checkExitPrice(type.trigger, price, side === 'sell', mark);
  const base = { venue, market, bot };
  const moved = triggerIntent(base, side, size, type.trigger, instrument, price, options.triggerSlippageBps);
  if (moved.type.kind === 'trigger') isMoved(type.triggerPrice, moved.type.triggerPrice);
  return moved;
}

/** A take profit, a stop or a closing limit at another price. */
export function movedExit(
  instrument: Instrument,
  mark: DecimalString,
  position: OpenPosition,
  order: Waiting,
  price: DecimalString,
  options: TicketOptions = DEFAULT_TICKET_OPTIONS,
): OrderIntent {
  if (order.intent.side !== opposite(position.side === 'long' ? 'buy' : 'sell')) {
    throw new InvalidOrderError('This order does not close the position held now');
  }
  const left = leftOf(order);
  const whole = compareDecimals(left, position.size) >= 0;
  const size = roundSize(instrument, whole ? position.size : left);
  if (compareDecimals(size, ZERO) <= 0) throw new InvalidOrderError('There is nothing left to close');
  if (!whole && compareDecimals(notionalOf(size, price), instrument.minNotional) < 0) {
    throw new InvalidOrderError(`An order must be worth at least ${instrument.minNotional} USDC`);
  }
  return repriced(instrument, mark, order.intent, size, price, options);
}

/** A limit entry at another price, with the same exits: they must still be on their side of it. */
export function movedEntry(
  instrument: Instrument,
  order: Waiting,
  exits: readonly TicketExit[],
  price: DecimalString,
): Ticket {
  const { type, side, size, reduceOnly } = order.intent;
  if (type.kind !== 'limit' || reduceOnly) throw new InvalidOrderError('Only a limit order changes price');
  if (compareDecimals(order.filled, ZERO) > 0) {
    throw new InvalidOrderError('Part of this order has filled: cancel what is left and place a new one');
  }
  const limit = limitPriceOf(instrument, price, side);
  isMoved(type.price, limit);
  for (const { intent } of exits) {
    if (intent.type.kind === 'trigger') {
      checkExitPrice(intent.type.trigger, intent.type.triggerPrice, side === 'buy', limit);
    }
  }
  const entry: OrderIntent = { ...order.intent, type: { ...type, price: limit } };
  return { entry, exits, price: limit, notional: notionalOf(size, limit) };
}

/** A stop goes on before the one it replaces is taken off; the other orders after. */
export function goesOnFirst(type: OrderType): boolean {
  return type.kind === 'trailing' || (type.kind === 'trigger' && type.trigger === 'stop');
}

/** The old order did part of the new one's work before it was taken off. */
function overtaken(next: Order, old: Order): boolean {
  return compareDecimals(next.intent.size, leftOf(old)) > 0;
}

/**
 * Whether an order that replaces another may leave: `drop` when the old one filled meanwhile, for
 * the new one would do the same again.
 */
export function replacementStep(next: Order, old: Order | undefined): 'send' | 'wait' | 'drop' {
  if (old === undefined || overtaken(next, old)) return 'drop';
  return goesOnFirst(next.intent.type) || isFinalStatus(old.status) ? 'send' : 'wait';
}

/** On the venue, or done there: the order it replaces is no longer needed. */
const TAKEN_OVER: ReadonlySet<Order['status']> = new Set(['open', 'partially_filled', 'filled']);

/**
 * The stops to take off, among a wallet's orders: those whose replacement is on the venue, and the
 * replacements of a stop that closed its part first.
 */
export function stopsToTakeOff(
  orders: readonly { readonly order: Order; readonly replaces: string | null }[],
): readonly string[] {
  const byId = new Map(orders.map((o) => [o.order.id, o.order]));
  return orders.flatMap(({ order: next, replaces }) => {
    const old = replaces === null ? undefined : byId.get(replaces);
    if (old === undefined || !goesOnFirst(next.intent.type)) return [];
    if (isFinalStatus(old.status)) return overtaken(next, old) && !isFinalStatus(next.status) ? [next.id] : [];
    return TAKEN_OVER.has(next.status) ? [old.id] : [];
  });
}
