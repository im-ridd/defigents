import type { AssetId } from '../ids/caip.ts';
import type { OrderSide } from './instrument.ts';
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
  /** The venue keeps an order's ids for life (`VenueFeatures.stableIds`). */
  readonly stableIds: boolean;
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
  /**
   * Our native orders the venue does not list as open, and the stops that may just have triggered:
   * to look up one by one.
   */
  readonly lookups: readonly string[];
  /** Open orders that are not ours. */
  readonly foreignOrders: readonly OpenVenueOrder[];
  /** Trades of no order of ours (liquidations and auto-deleveraging are the venue's, not foreign). */
  readonly foreignFills: readonly VenueFillRecord[];
}

/**
 * Where a stop that triggers goes on under another id, an order or a trade nobody knows may be its:
 * the stop is looked up, and for this long the unknown one is left out, neither ours nor foreign.
 */
export const UNSETTLED_MS = 45_000;

/** Sent to the venue, so it may hold or have closed them; `pending` has not left yet. */
const ON_THE_VENUE: ReadonlySet<OrderStatus> = new Set(['submitted', 'open', 'partially_filled', 'unknown']);
const WAITING_FOR_ANSWER: ReadonlySet<OrderStatus> = new Set(['pending', 'submitted', 'unknown']);

function ownerOf(ours: OurOrders, orderId: string | undefined, venueOrderId: string): string | null {
  if (orderId !== undefined && ours.ids.has(orderId)) return orderId;
  return ours.byVenueId.get(venueOrderId) ?? null;
}

/** Our triggers on the venue that an unknown order or trade without our id may have come from. */
function possibleTriggers(
  input: ReconcileInput,
  found: { readonly orderId: string | undefined; readonly market: AssetId; readonly side: OrderSide },
  at: Date | undefined,
): string[] {
  if (input.stableIds || found.orderId !== undefined || at === undefined) return [];
  if (input.now.getTime() - at.getTime() > UNSETTLED_MS) return [];
  return input.orders
    .filter((o) => {
      const { type, market, side } = o.intent;
      const waits = o.execution === 'native' && type.kind === 'trigger' && ON_THE_VENUE.has(o.status);
      return waits && market === found.market && side === found.side;
    })
    .map((o) => o.id);
}

function push(events: Map<string, OrderEvent[]>, orderId: string, event: OrderEvent): void {
  const list = events.get(orderId);
  if (list) list.push(event);
  else events.set(orderId, [event]);
}

/** Open orders: ours are accepted if they were waiting for an answer, the others are someone else's. */
function readOpen(input: ReconcileInput, byId: ReadonlyMap<string, Order>, events: Map<string, OrderEvent[]>) {
  const listed = new Set<string>();
  const unknown: { readonly open: OpenVenueOrder; readonly triggers: readonly string[] }[] = [];
  for (const open of input.open) {
    const owner = ownerOf(input.ours, open.orderId, open.venueOrderId);
    if (owner === null) {
      unknown.push({ open, triggers: open.reduceOnly ? possibleTriggers(input, open, open.placedAt) : [] });
      continue;
    }
    listed.add(owner);
    const order = byId.get(owner);
    if (order && (order.venueOrderId === null || WAITING_FOR_ANSWER.has(order.status))) {
      push(events, owner, { type: 'accepted', at: input.now, venueOrderId: open.venueOrderId });
    }
  }
  return {
    listed,
    triggered: unknown.flatMap((u) => u.triggers),
    foreignOrders: unknown.filter((u) => u.triggers.length === 0).map((u) => u.open),
  };
}

/** Whose each fill is; a trade of no order may be of a stop that has just triggered. */
function ownedFills(input: ReconcileInput) {
  const read = input.fills.map((fill) => {
    const orderId = ownerOf(input.ours, fill.orderId, fill.venueOrderId);
    const triggers = orderId === null && fill.kind === 'trade' ? possibleTriggers(input, fill, fill.at) : [];
    return { fill, orderId, triggers };
  });
  return {
    triggered: read.flatMap((r) => r.triggers),
    fills: read.filter((r) => r.triggers.length === 0).map(({ fill, orderId }): OwnedFill => ({ fill, orderId })),
  };
}

/** Fills: each one stored with its owner; ours move their order on, trades of no order are foreign. */
function readFills(input: ReconcileInput, byId: ReadonlyMap<string, Order>, events: Map<string, OrderEvent[]>) {
  const { fills, triggered } = ownedFills(input);
  for (const { fill, orderId } of fills) {
    const order = orderId === null ? undefined : byId.get(orderId);
    if (!order) continue;
    // A fill says the order reached the venue, whatever the answer to its send was.
    if (order.venueOrderId === null && !events.get(order.id)?.some((e) => e.type === 'accepted')) {
      push(events, order.id, { type: 'accepted', at: input.now, venueOrderId: fill.venueOrderId });
    }
    push(events, order.id, { type: 'fill', at: fill.at, fill });
  }
  const foreignFills = fills.flatMap((f) => (f.orderId === null && f.fill.kind === 'trade' ? [f.fill] : []));
  return { fills, triggered, foreignFills };
}

export function reconcile(input: ReconcileInput): Reconciliation {
  const byId = new Map(input.orders.map((o) => [o.id, o]));
  const events = new Map<string, OrderEvent[]>();
  const open = readOpen(input, byId, events);
  const { fills, triggered, foreignFills } = readFills(input, byId, events);
  const maybeTriggered = new Set([...open.triggered, ...triggered]);
  const lookups = input.orders
    .filter((o) => o.execution === 'native' && ON_THE_VENUE.has(o.status))
    .filter((o) => !open.listed.has(o.id) || maybeTriggered.has(o.id))
    .map((o) => o.id);
  return { events, fills, lookups, foreignOrders: open.foreignOrders, foreignFills };
}
