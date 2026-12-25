import { decimal, type DecimalString } from '../decimal.ts';
import { compareDecimals, multiplyDecimals, subtractDecimals } from '../decimal-math.ts';
import {
  DEFAULT_TICKET_OPTIONS,
  exitPlan,
  hasExits,
  InvalidOrderError,
  type ExitInput,
  type TicketExit,
  type TicketOptions,
} from './exit-plan.ts';
import { isValidPrice, notionalOf, roundPrice, roundSize, type Instrument, type OrderSide } from './instrument.ts';
import type { MandateMarket, OrderMandate } from './mandate.ts';
import type { OrderIntent } from './order.ts';
import { shiftedByBps } from './risk.ts';

/**
 * A manual order as the user fills it in (Agents 3-6b, 3-7a), made into intents: the entry and its
 * exits (`exit-plan.ts`), with every price rounded to the venue's rule, and the one-time mandate that
 * lets the signer sign exactly this entry. Pure: the API reads the market and the mark, this decides.
 */

const ZERO = decimal('0');

export interface TicketInput extends ExitInput {
  readonly side: OrderSide;
  /** Base units of the market (coins), rounded down to the lot. */
  readonly size: DecimalString;
  readonly kind: 'market' | 'limit';
  /** For limit orders. */
  readonly limitPrice?: DecimalString | undefined;
  readonly postOnly?: boolean | undefined;
  /** Only shrinks a position: no exits, no mandate. */
  readonly reduceOnly: boolean;
}

export interface Ticket {
  readonly entry: OrderIntent;
  readonly exits: readonly TicketExit[];
  /** The price written in the entry: the limit, or the worst a market order accepts. */
  readonly price: DecimalString;
  /** Size × price: the most the entry is worth. */
  readonly notional: DecimalString;
}

/** A limit as the venue takes it. */
export function limitPriceOf(instrument: Instrument, limit: DecimalString | undefined, side: OrderSide): DecimalString {
  if (limit === undefined || compareDecimals(limit, ZERO) <= 0) throw new InvalidOrderError('Enter a limit price');
  const price = roundPrice(instrument, limit, side);
  if (!isValidPrice(instrument, price)) throw new InvalidOrderError('The limit price is not valid on this market');
  return price;
}

function entryPrice(instrument: Instrument, mark: DecimalString, input: TicketInput, options: TicketOptions) {
  if (input.kind === 'limit') return limitPriceOf(instrument, input.limitPrice, input.side);
  const worst = shiftedByBps(mark, options.slippageBps, input.side === 'buy' ? 1 : -1);
  return roundPrice(instrument, worst, input.side);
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
  if (input.reduceOnly && hasExits(input)) throw new InvalidOrderError('A closing order takes no exits');
  const reference = input.kind === 'limit' ? price : mark;
  const exits = exitPlan(instrument, input.side, size, reference, input, { ...options, withEntry: true });
  return { entry, exits, price, notional: notionalOf(size, price) };
}

/** A position already open, as the exits for it need it. */
export interface OpenPosition {
  readonly side: 'long' | 'short';
  /** Coins, positive. */
  readonly size: DecimalString;
}

export interface CloseInput {
  /** The share of the position to close, whole percent; all of it by default. */
  readonly percent?: number | undefined;
  /** Waits for this price or better; at the market without it. */
  readonly limitPrice?: DecimalString | undefined;
}

/**
 * Closes a position, whole or a share of it, at the market or at a limit. A part, and what stays
 * open, must each be worth an order on the venue: a rest below that could not be reduced again.
 */
export function closeTicket(
  instrument: Instrument,
  mark: DecimalString,
  position: OpenPosition,
  { percent = 100, limitPrice }: CloseInput = {},
  options: TicketOptions = DEFAULT_TICKET_OPTIONS,
): Ticket {
  if (!Number.isInteger(percent) || percent < 1 || percent > 100) {
    throw new InvalidOrderError('Choose a share of the position between 1% and 100%');
  }
  const share = multiplyDecimals(multiplyDecimals(position.size, decimal(String(percent))), decimal('0.01'));
  const size = percent === 100 ? position.size : roundSize(instrument, share);
  if (percent < 100) {
    const tooSmall = (part: DecimalString): boolean =>
      compareDecimals(notionalOf(part, limitPrice ?? mark), instrument.minNotional) < 0;
    if (tooSmall(size)) {
      throw new InvalidOrderError(`The part to close must be worth at least ${instrument.minNotional} USDC`);
    }
    if (tooSmall(subtractDecimals(position.size, size))) {
      throw new InvalidOrderError(
        `What is left would be worth less than ${instrument.minNotional} USDC: close the whole position instead`,
      );
    }
  }
  const side: OrderSide = position.side === 'long' ? 'sell' : 'buy';
  const kind = limitPrice === undefined ? 'market' : 'limit';
  return buildTicket(instrument, mark, { side, size, kind, limitPrice, reduceOnly: true }, options);
}

/** Exits for a position already open: each goes on its own, at once or when the engine says. */
export function protectPosition(
  instrument: Instrument,
  mark: DecimalString,
  position: OpenPosition,
  input: ExitInput,
  options: TicketOptions = DEFAULT_TICKET_OPTIONS,
): readonly TicketExit[] {
  if (!hasExits(input)) throw new InvalidOrderError('Choose at least one exit');
  const size = roundSize(instrument, position.size);
  if (compareDecimals(size, ZERO) <= 0) throw new InvalidOrderError('There is no position to protect');
  const entrySide: OrderSide = position.side === 'long' ? 'buy' : 'sell';
  return exitPlan(instrument, entrySide, size, mark, input, { ...options, withEntry: false });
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
