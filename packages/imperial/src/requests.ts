import {
  compareDecimals,
  decimal,
  divideDecimals,
  multiplyDecimals,
  subtractDecimals,
  addDecimals,
  VenueRefusedError,
  type DecimalString,
  type OrderSide,
} from '@defigents/core';
import {
  unsupported,
  type ImperialClose,
  type ImperialEntry,
  type ImperialExit,
  type ImperialTrailing,
} from './actions.ts';
import { PROFILE_INDEX } from './addresses.ts';
import type { RawPosition } from './api.ts';
import { WHOLE_BPS, type ClosedPart } from './closed-part.ts';
import { fromUnits, PRICE_PLACES, toUnits, USD_PLACES } from './units.ts';

/**
 * Imperial's own requests, written from what the signer allowed (ADR 0057). The price an order may
 * reach is a share of a reference (`slippageBps`): the share is rounded so that it never goes past our
 * worst price. Pure: what they need of the market and of the position is read before.
 */

/** Imperial's own venue, the only one that still trades. */
const VENUE_CODE = 7;
const MARKET = 0;
const LIMIT = 1;
const TRIGGER = 2;
const TRAILING = 4;
const OPEN = 0;
const CLOSE = 1;
/** Isolated margin: Imperial picks which of the market's two isolated accounts. */
const ISOLATED = 1;
/** Of a resting limit, where it does not count: it fills at its price or better. */
const LIMIT_SLIPPAGE_BPS = 100;
const BPS = decimal('10000');
const ZERO = decimal('0');
const ONE = decimal('1');

/** An order as Imperial takes it. */
export type OrderBody = Readonly<Record<string, unknown>>;

export interface OrderPlace {
  readonly wallet: string;
  readonly symbol: string;
}

/** What an order at market needs to know of its market, read just before. */
export interface MarketNow {
  readonly mark: DecimalString;
  readonly sizeDecimals: number;
}

/** Imperial takes JSON numbers: one past 2^53 would not arrive as written. */
function whole(units: bigint): number {
  if (units < 0n || units > BigInt(Number.MAX_SAFE_INTEGER)) throw unsupported('the order is too large to write');
  return Number(units);
}

const dollars = (value: DecimalString): number => whole(toUnits(value, USD_PLACES, 'up'));
const LONG = 0;
const SHORT = 1;
/** The side of the position an order opens, or closes. */
const opens = (side: OrderSide): number => (side === 'buy' ? LONG : SHORT);
const closes = (side: OrderSide): number => (side === 'sell' ? LONG : SHORT);

/** How far from the reference the order may go before our worst price, in whole basis points. */
export function slippageBps(side: OrderSide, reference: DecimalString, worst: DecimalString): number {
  const room = side === 'buy' ? subtractDecimals(worst, reference) : subtractDecimals(reference, worst);
  const bps = divideDecimals(multiplyDecimals(room, BPS), reference, 0);
  if (bps === undefined || compareDecimals(room, ZERO) <= 0 || compareDecimals(bps, ONE) < 0) {
    throw new VenueRefusedError('rejected', 'the price moved past the worst one accepted: nothing was sent');
  }
  return Math.min(Number(bps), WHOLE_BPS);
}

function bodyOf(place: OrderPlace, fields: OrderBody): OrderBody {
  return {
    wallet: place.wallet,
    symbol: place.symbol,
    profileIndex: PROFILE_INDEX,
    underwriter: VENUE_CODE,
    requestedHedgeVenue: 0,
    priority: 0,
    ...fields,
  };
}

/**
 * What an order at market is worth, in dollars: Imperial takes no size in coins there ("not available
 * yet"), and cuts the dollars at the price it trades at down to the lot. Half a lot more keeps our
 * coins when the price moves a little; when it moves more they come out a few lots away.
 */
function marketValue(size: DecimalString, { mark, sizeDecimals }: MarketNow): DecimalString {
  const halfLot = fromUnits(5n, sizeDecimals + 1);
  return multiplyDecimals(addDecimals(size, halfLot), mark);
}

const marginOf = (value: DecimalString, leverage: number): DecimalString =>
  divideDecimals(value, decimal(String(leverage)), USD_PLACES + 2) ?? value;

export function entryBody(place: OrderPlace, entry: ImperialEntry, now: MarketNow): OrderBody {
  const { side, size, price, leverage } = entry;
  const common = { action: OPEN, side: opens(side), leverage, extraData: { sunriseSeat: ISOLATED } };
  if (entry.kind === 'limit') {
    const value = multiplyDecimals(size, price);
    return bodyOf(place, {
      ...common,
      orderType: LIMIT,
      // Imperial cuts value / price down to the lot: rounded up here, it gives exactly our coins.
      sizeUsd: dollars(value),
      collateralAmount: dollars(marginOf(value, leverage)),
      marketPrice: dollars(price),
      triggerPrice: whole(toUnits(price, PRICE_PLACES, 'down')),
      // A buy waits for the price at or below its own, a sell at or above.
      triggerCondition: side === 'buy' ? 1 : 0,
      slippageBps: LIMIT_SLIPPAGE_BPS,
    });
  }
  const bps = slippageBps(side, now.mark, price);
  const value = marketValue(size, now);
  return bodyOf(place, {
    ...common,
    orderType: MARKET,
    sizeUsd: dollars(value),
    collateralAmount: dollars(marginOf(value, leverage)),
    marketPrice: whole(toUnits(now.mark, USD_PLACES, 'down')),
    triggerPrice: 0,
    triggerCondition: 0,
    slippageBps: bps,
  });
}

/** The position an exit or a close is for, and how much of it. */
export interface HeldPosition {
  readonly position: Pick<RawPosition, 'sunriseMarginSeat' | 'openingSlot'>;
  readonly part: ClosedPart;
}

/** Which position it is: a later one on the same side is never touched. */
function targetOf({ position }: HeldPosition): OrderBody {
  const seat = position.sunriseMarginSeat ?? null;
  let sunriseSeat = 0;
  if (seat !== null) sunriseSeat = seat.endsWith('#2') ? 2 : ISOLATED;
  return { sunriseSeat, sunrisePositionEpoch: position.openingSlot };
}

/**
 * How much an order that rests closes. Imperial writes its size at once and refuses it without one,
 * whatever `closeBps` says. A part goes by its dollars alone, which stay the same coins: a share would
 * be taken of what other exits leave.
 */
const restingSize = ({ whole: all, sizeUsd }: ClosedPart): OrderBody => ({
  sizeUsd: dollars(sizeUsd),
  ...(all ? { closeBps: WHOLE_BPS } : {}),
});

/** Of the position its entry opens: all of it. */
const OF_ITS_ENTRY: OrderBody = { sizeUsd: 0, closeBps: WHOLE_BPS };

/**
 * An exit that waits for its price: of a position held (`held`), or of the entry it is sent with. This
 * one closes all its entry opens, or, where the entry adds to a position (`added`), its coins alone.
 */
export function exitBody(
  place: OrderPlace,
  exit: ImperialExit,
  { held, added }: { readonly held?: HeldPosition; readonly added?: ClosedPart | undefined } = {},
): OrderBody {
  const { kind, side, trigger, price } = exit;
  const profit = kind === 'take-profit';
  // A long takes its profit above and stops below; a short the other way round.
  const above = profit === (side === 'sell');
  const part = held?.part ?? added;
  return bodyOf(place, {
    action: CLOSE,
    orderType: TRIGGER,
    side: closes(side),
    ...(part === undefined ? OF_ITS_ENTRY : restingSize(part)),
    collateralAmount: 0,
    marketPrice: dollars(trigger),
    triggerPrice: whole(toUnits(trigger, PRICE_PLACES, 'down')),
    triggerCondition: above ? 0 : 1,
    slippageBps: slippageBps(side, trigger, price),
    extraData: {
      closeRole: profit ? 'tp' : 'sl',
      ...(held === undefined ? { sunriseSeat: ISOLATED } : targetOf(held)),
    },
  });
}

/** How far past its level a trailing stop may fill, as our own stops. */
const TRAILING_SLIPPAGE_BPS = 500;
/** For one that starts at once: how far below its first level (above, for a short) it still sells. */
const TRAILING_ROOM = decimal('0.05');

/**
 * Imperial's own trailing stop (ADR 0058), as its site writes it. It starts to follow once the price
 * is a distance past `worstPrice`, and never closes at a level worse than that: "if the price jumps
 * past it, this stop does not sell". So one with an activation price has it a distance behind that
 * price, and one that starts at once has it well behind the first level.
 */
export function trailingBody(
  place: OrderPlace,
  trailing: ImperialTrailing,
  now: MarketNow,
  held: HeldPosition,
): OrderBody {
  const { side, distance, activation } = trailing;
  const long = side === 'sell';
  const room = activation === null ? multiplyDecimals(now.mark, TRAILING_ROOM) : ZERO;
  const back = addDecimals(distance, room);
  const from = activation ?? now.mark;
  const worst = long ? subtractDecimals(from, back) : addDecimals(from, back);
  if (compareDecimals(worst, ZERO) <= 0) throw unsupported('the trailing distance is too large for the price');
  return bodyOf(place, {
    action: CLOSE,
    orderType: TRAILING,
    side: closes(side),
    ...restingSize(held.part),
    collateralAmount: 0,
    marketPrice: 0,
    triggerPrice: whole(toUnits(now.mark, PRICE_PLACES, 'down')),
    triggerCondition: long ? 1 : 0,
    slippageBps: TRAILING_SLIPPAGE_BPS,
    extraData: {
      worstPrice: whole(toUnits(worst, PRICE_PLACES, 'down')),
      ratchetSize: whole(toUnits(distance, PRICE_PLACES, 'down')),
      triggerDelaySeconds: 0,
      ...targetOf(held),
    },
  });
}

/** A position, or a part of it, at market. Size and margin go along: without them Imperial finds it too small to close. */
export function closeBody(place: OrderPlace, close: ImperialClose, now: MarketNow, held: HeldPosition): OrderBody {
  const { bps, sizeUsd, collateralUsd } = held.part;
  return bodyOf(place, {
    action: CLOSE,
    orderType: MARKET,
    side: closes(close.side),
    sizeUsd: dollars(sizeUsd),
    closeBps: bps,
    collateralAmount: dollars(collateralUsd),
    marketPrice: whole(toUnits(now.mark, USD_PLACES, 'down')),
    triggerPrice: 0,
    triggerCondition: 0,
    slippageBps: slippageBps(close.side, now.mark, close.price),
    extraData: targetOf(held),
  });
}

export const cancelBody = (wallet: string, orderPda: string): OrderBody => ({
  wallet,
  profileIndex: PROFILE_INDEX,
  orderPda,
});
