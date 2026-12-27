import {
  addDecimals,
  compareDecimals,
  decimal,
  divideDecimals,
  multiplyDecimals,
  notionalOf,
  roundSize,
  roundToStep,
  subtractDecimals,
  wholePosition,
  type DecimalString,
  type Instrument,
  type VenueFillRecord,
  type VenueOrderView,
} from '@defigents/core';
import type { TraderDeps } from './deps.ts';
import type { StoredOrder, WalletRef } from './store.ts';

/**
 * What some stops whose price was reached left open. Our own state may be a reconciliation late, and
 * a stop may be for a part of its position: the venue is asked what each did, and its trades how much.
 */

const ZERO = decimal('0');
const HALF = decimal('0.5');

export interface Unserved {
  /** Coins the stops should have closed and nobody did. */
  readonly missing: DecimalString;
  /** The stops the venue does not say are filled. */
  readonly stops: readonly StoredOrder[];
}

/** The ids their trades carry: ours, or the venue's, or that of the order a stop goes on under. */
function idsOf(orders: readonly StoredOrder[], views: readonly (VenueOrderView | null)[]): ReadonlySet<string> {
  const venueIds = [
    ...orders.map((o) => o.order.venueOrderId),
    ...views.flatMap((v) => (v === null ? [] : [v.venueOrderId, v.successorId])),
  ];
  return new Set([...orders.map((o) => o.order.id), ...venueIds.filter((id) => typeof id === 'string')]);
}

const isOf = (fill: VenueFillRecord, ids: ReadonlySet<string>): boolean =>
  ids.has(fill.venueOrderId) || (fill.orderId !== undefined && ids.has(fill.orderId));

const sum = (values: readonly DecimalString[]): DecimalString => values.reduce(addDecimals, ZERO);

/**
 * The stops of one market, with what closed in their place: other orders of the same exit (the engine
 * takes over a trailing stop the venue dropped) and `closes`, those placed here before.
 */
export async function unservedBy(
  { venue, store }: Pick<TraderDeps, 'venue' | 'store'>,
  ref: WalletRef,
  account: string,
  due: readonly StoredOrder[],
  closes: readonly string[],
): Promise<Unserved> {
  const asked: { stop: StoredOrder; view: VenueOrderView | null }[] = [];
  for (const stop of due) asked.push({ stop, view: await venue.findOrder(account, stop.order) });
  const left = asked.filter(({ view }) => view?.status !== 'filled');
  const stops = left.map(({ stop }) => stop);
  if (stops.length === 0) return { missing: ZERO, stops };
  // One that reached the venue has its time; without it, all the trades are read rather than too few.
  const since = new Date(Math.min(...stops.map((o) => o.submittedAt?.getTime() ?? 0)));
  const exits = stops.flatMap((o) => (o.managedBy === null ? [] : [o.managedBy]));
  const others = [
    ...(exits.length === 0 ? [] : await store.managedOrders(ref, exits)),
    ...(closes.length === 0 ? [] : await store.ordersByIds(ref, closes)),
  ];
  const ids = idsOf(
    [...stops, ...others],
    left.map(({ view }) => view),
  );
  const fills = await venue.fills(account, since);
  const closed = sum(fills.filter((f) => isOf(f, ids)).map((f) => f.size));
  const missing = subtractDecimals(sum(stops.map((o) => o.order.intent.size)), closed);
  return { missing: compareDecimals(missing, ZERO) > 0 ? missing : ZERO, stops };
}

/**
 * How much to close for what is missing: never more than is held, all of it where the venue only
 * closes whole positions. A part under the venue's smallest order becomes that order, unless it is
 * mere rounding: then nothing is.
 */
export function sizeToClose(
  instrument: Instrument,
  positionSize: DecimalString,
  missing: DecimalString,
  mark: DecimalString,
  whole: boolean,
): DecimalString | null {
  const held = wholePosition(instrument, positionSize);
  if (held === null || compareDecimals(missing, ZERO) <= 0) return null;
  if (whole || compareDecimals(missing, held) >= 0) return held;
  const { minNotional, lot } = instrument;
  const value = notionalOf(missing, mark);
  if (compareDecimals(value, minNotional) >= 0) return roundSize(instrument, missing);
  const smallest = divideDecimals(minNotional, mark, 18);
  if (smallest === undefined || compareDecimals(value, multiplyDecimals(minNotional, HALF)) < 0) return null;
  const least = roundToStep(smallest, lot, 'up');
  return compareDecimals(least, held) < 0 ? least : held;
}
