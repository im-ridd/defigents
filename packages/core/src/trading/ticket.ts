import { DomainError } from '../errors.ts';
import { decimal, type DecimalString } from '../decimal.ts';
import { compareDecimals } from '../decimal-math.ts';
import { isValidPrice, notionalOf, roundPrice, roundSize, type Instrument, type OrderSide } from './instrument.ts';
import type { MandateMarket, OrderMandate } from './mandate.ts';
import type { OrderIntent } from './order.ts';
import { shiftedByBps } from './risk.ts';

/**
 * A manual order as the user fills it in (Agents 3-6b), made into intents: the entry and its take
 * profit and stop, with every price rounded to the venue's rule, and the one-time mandate that lets
 * the signer sign exactly this entry. Pure: the API reads the market and the mark, this decides.
 */

export interface TicketInput {
  readonly side: OrderSide;
  /** Base units of the market (coins), rounded down to the lot. */
  readonly size: DecimalString;
  readonly kind: 'market' | 'limit';
  /** For limit orders. */
  readonly limitPrice?: DecimalString | undefined;
  readonly postOnly?: boolean | undefined;
  /** Trigger prices of the exits sent with the entry. */
  readonly takeProfit?: DecimalString | undefined;
  readonly stopLoss?: DecimalString | undefined;
  /** Only shrinks a position: no exits, no mandate. */
  readonly reduceOnly: boolean;
}

export interface TicketOptions {
  /** How far from the mark a market order may pay or take. */
  readonly slippageBps: number;
  /** How far past its trigger a take profit or stop may fill (it turns into a market order). */
  readonly triggerSlippageBps: number;
}

export interface Ticket {
  readonly entry: OrderIntent;
  readonly exits: readonly OrderIntent[];
  /** The price written in the entry: the limit, or the worst a market order accepts. */
  readonly price: DecimalString;
  /** Size × price: the most the entry is worth. */
  readonly notional: DecimalString;
}

/** The order cannot be made as asked; the message is for the user. */
export class InvalidOrderError extends DomainError {
  readonly code = 'INVALID_ORDER';
}

export const DEFAULT_TICKET_OPTIONS: TicketOptions = { slippageBps: 100, triggerSlippageBps: 500 };

const ZERO = decimal('0');

function opposite(side: OrderSide): OrderSide {
  return side === 'buy' ? 'sell' : 'buy';
}

/** The price a trigger order fills at worst: past its trigger, against the side that sells or buys. */
function exitIntent(
  base: Omit<OrderIntent, 'side' | 'type' | 'reduceOnly'>,
  side: OrderSide,
  trigger: 'take-profit' | 'stop',
  instrument: Instrument,
  triggerAt: DecimalString,
  slippageBps: number,
): OrderIntent {
  const triggerPrice = roundPrice(instrument, triggerAt, side);
  const worst = shiftedByBps(triggerPrice, slippageBps, side === 'buy' ? 1 : -1);
  return {
    ...base,
    side,
    reduceOnly: true,
    type: { kind: 'trigger', trigger, triggerPrice, worstPrice: roundPrice(instrument, worst, side) },
  };
}

function entryPrice(instrument: Instrument, mark: DecimalString, input: TicketInput, options: TicketOptions) {
  if (input.kind === 'limit') {
    const limit = input.limitPrice;
    if (limit === undefined || compareDecimals(limit, ZERO) <= 0) throw new InvalidOrderError('Enter a limit price');
    const price = roundPrice(instrument, limit, input.side);
    if (!isValidPrice(instrument, price)) throw new InvalidOrderError('The limit price is not valid on this market');
    return price;
  }
  const worst = shiftedByBps(mark, options.slippageBps, input.side === 'buy' ? 1 : -1);
  return roundPrice(instrument, worst, input.side);
}

/** A take profit above the price for a long (below for a short), a stop on the other side. */
function checkExits(input: TicketInput, reference: DecimalString): void {
  const long = input.side === 'buy';
  if (input.takeProfit !== undefined) {
    const above = compareDecimals(input.takeProfit, reference) > 0;
    if (above !== long) throw new InvalidOrderError(`The take profit must be ${long ? 'above' : 'below'} the price`);
  }
  if (input.stopLoss !== undefined) {
    const below = compareDecimals(input.stopLoss, reference) < 0;
    if (below !== long) throw new InvalidOrderError(`The stop must be ${long ? 'below' : 'above'} the price`);
  }
}

export function buildTicket(
  instrument: Instrument,
  mark: DecimalString,
  input: TicketInput,
  options: TicketOptions = DEFAULT_TICKET_OPTIONS,
): Ticket {
  const size = roundSize(instrument, input.size);
  if (compareDecimals(size, ZERO) <= 0)
    throw new InvalidOrderError(`The size is below the smallest step (${instrument.lot})`);
  const price = entryPrice(instrument, mark, input, options);
  const base = { venue: instrument.venue, market: instrument.market, size, bot: null };
  const type: OrderIntent['type'] =
    input.kind === 'limit'
      ? { kind: 'limit', price, timeInForce: input.postOnly === true ? 'post-only' : 'gtc' }
      : { kind: 'market', worstPrice: price };
  const entry: OrderIntent = { ...base, side: input.side, type, reduceOnly: input.reduceOnly };
  const hasExits = input.takeProfit !== undefined || input.stopLoss !== undefined;
  if (input.reduceOnly && hasExits) throw new InvalidOrderError('A closing order takes no take profit or stop');
  checkExits(input, input.kind === 'limit' ? price : mark);
  const exitSide = opposite(input.side);
  const exits = [
    ...(input.takeProfit === undefined
      ? []
      : [exitIntent(base, exitSide, 'take-profit', instrument, input.takeProfit, options.triggerSlippageBps)]),
    ...(input.stopLoss === undefined
      ? []
      : [exitIntent(base, exitSide, 'stop', instrument, input.stopLoss, options.triggerSlippageBps)]),
  ];
  return { entry, exits, price, notional: notionalOf(size, price) };
}

/**
 * The mandate of one order: this market, this side, this price bound and value, the leverage asked;
 * it expires soon, and the signer signs nothing else inside it.
 */
export function ticketMandate(
  id: string,
  instrument: Instrument,
  ticket: Ticket,
  leverage: number,
  expiresAt: Date,
): OrderMandate {
  const { side } = ticket.entry;
  const market: MandateMarket = {
    asset: instrument.market,
    venueRef: instrument.venueRef,
    maxBuyPrice: side === 'buy' ? ticket.price : null,
    minSellPrice: side === 'sell' ? ticket.price : null,
  };
  return {
    kind: 'orders',
    id,
    venue: instrument.venue,
    markets: [market],
    sides: [side],
    maxOrderNotional: ticket.notional,
    maxTotalNotional: ticket.notional,
    maxLeverage: leverage,
    crossMargin: false,
    reduceOnly: false,
    expiresAt,
  };
}
