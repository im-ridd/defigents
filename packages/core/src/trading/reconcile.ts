import type { Order, OrderEvent, OrderStatus } from './order.ts';
import type { OpenVenueOrder, VenueFillRecord } from './venue.ts';

/**
 * Reconciliation (ADR 0042): what the venue says against what we wrote. The venue is the truth:
 * its open orders and fills become events of our orders; an open order or a trade fill that is not
 * ours means someone else used the account's keys. Pure: the engine reads, this compares, the engine
 * applies and records.
 */

/** Our orders as the engine knows them, to tell ours from someone else's. */
export interface OurOrders {
  /** Our order id for each venue order id the venue gave us. */
  readonly byVenueId: ReadonlyMap<string, string>;
  /** Every id of our orders on this account, final ones too. */
  readonly ids: ReadonlySet<string>;
}

export interface ReconcileInput {
  readonly now: Date;
  /**
   * Our orders to bring up to date: those not final, and those the fills name (a fill read late
   * after a cancel still counts).
   */
  readonly orders: readonly Order[];
  readonly ours: OurOrders;
  readonly open: readonly OpenVenueOrder[];
  readonly fills: readonly VenueFillRecord[];
}

export interface OwnedFill {
  readonly fill: VenueFillRecord;
  /** Our order id; null for a fill of no order of ours (a liquidation, or someone else's). */
  readonly orderId: string | null;
}

export interface Reconciliation {
  /** Events per order id, in the order to apply them. */
  readonly events: ReadonlyMap<string, readonly OrderEvent[]>;
  /** Every fill read, to store once each. */
  readonly fills: readonly OwnedFill[];
  /** Our native orders the venue does not list as open: to look up one by one by their id. */
  readonly lookups: readonly string[];
  /** Open orders that are not ours. */
  readonly foreignOrders: readonly OpenVenueOrder[];
  /** Trades of no order of ours (liquidations and auto-deleveraging are the venue's, not foreign). */
  readonly foreignFills: readonly VenueFillRecord[];
}

/** Sent to the venue, so it may hold or have closed them; `pending` has not left yet. */
const ON_THE_VENUE: ReadonlySet<OrderStatus> = new Set(['submitted', 'open', 'partially_filled', 'unknown']);
const WAITING_FOR_ANSWER: ReadonlySet<OrderStatus> = new Set(['pending', 'submitted', 'unknown']);

function ownerOf(ours: OurOrders, orderId: string | undefined, venueOrderId: string): string | null {
  if (orderId !== undefined && ours.ids.has(orderId)) return orderId;
  return ours.byVenueId.get(venueOrderId) ?? null;
}

function push(events: Map<string, OrderEvent[]>, orderId: string, event: OrderEvent): void {
  const list = events.get(orderId);
  if (list) list.push(event);
  else events.set(orderId, [event]);
}

/** Open orders: ours are accepted if they were waiting for an answer, the others are someone else's. */
function readOpen(input: ReconcileInput, byId: ReadonlyMap<string, Order>, events: Map<string, OrderEvent[]>) {
  const listed = new Set<string>();
  const foreignOrders: OpenVenueOrder[] = [];
  for (const open of input.open) {
    const owner = ownerOf(input.ours, open.orderId, open.venueOrderId);
    if (owner === null) {
      foreignOrders.push(open);
      continue;
    }
    listed.add(owner);
    const order = byId.get(owner);
    if (order && (order.venueOrderId === null || WAITING_FOR_ANSWER.has(order.status))) {
      push(events, owner, { type: 'accepted', at: input.now, venueOrderId: open.venueOrderId });
    }
  }
  return { listed, foreignOrders };
}

/** Fills: each one stored with its owner; ours move their order on, trades of no order are foreign. */
function readFills(input: ReconcileInput, byId: ReadonlyMap<string, Order>, events: Map<string, OrderEvent[]>) {
  const fills: OwnedFill[] = [];
  const foreignFills: VenueFillRecord[] = [];
  for (const fill of input.fills) {
    const owner = ownerOf(input.ours, fill.orderId, fill.venueOrderId);
    fills.push({ fill, orderId: owner });
    if (owner === null) {
      if (fill.kind === 'trade') foreignFills.push(fill);
      continue;
    }
    const order = byId.get(owner);
    if (!order) continue;
    // A fill says the order reached the venue, whatever the answer to its send was.
    if (order.venueOrderId === null && !events.get(owner)?.some((e) => e.type === 'accepted')) {
      push(events, owner, { type: 'accepted', at: input.now, venueOrderId: fill.venueOrderId });
    }
    push(events, owner, { type: 'fill', at: fill.at, fill });
  }
  return { fills, foreignFills };
}

export function reconcile(input: ReconcileInput): Reconciliation {
  const byId = new Map(input.orders.map((o) => [o.id, o]));
  const events = new Map<string, OrderEvent[]>();
  const { listed, foreignOrders } = readOpen(input, byId, events);
  const { fills, foreignFills } = readFills(input, byId, events);
  const lookups = input.orders
    .filter((o) => o.execution === 'native' && ON_THE_VENUE.has(o.status) && !listed.has(o.id))
    .map((o) => o.id);
  return { events, fills, lookups, foreignOrders, foreignFills };
}
