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
  /** Our order id for each venue order id the venue gave us, and for each id an order was signed with. */
  readonly byVenueId: ReadonlyMap<string, string>;
  /** Our order id for each trade already stored: a venue may forget whose an old one was (Arch). */
  readonly byFillId?: ReadonlyMap<string, string> | undefined;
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
  /** Orders are done in exactly the coins asked (`VenueFeatures.exactSizes`). */
  readonly exactSizes: boolean;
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
   * Our native orders the venue does not list as open, and those an unknown order or trade may
   * belong to: to look up one by one.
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
/**
 * The same for an order whose venue id is not known for sure: sent without an answer, or a market
 * order on a venue that tells it only by its trade. A trade may be listed late.
 */
export const UNIDENTIFIED_MS = 150_000;

/** Sent to the venue, so it may hold or have closed them; `pending` has not left yet. */
const ON_THE_VENUE: ReadonlySet<OrderStatus> = new Set(['submitted', 'open', 'partially_filled', 'unknown']);
const WAITING_FOR_ANSWER: ReadonlySet<OrderStatus> = new Set(['pending', 'submitted', 'unknown']);

type Named = Pick<OpenVenueOrder, 'orderId' | 'venueOrderId' | 'sentAs'>;

/** Whose an open order or a trade is, by any id it carries; null when it is none of ours. */
export function ownerOf(ours: OurOrders, { orderId, venueOrderId, sentAs }: Named, fillId?: string): string | null {
  if (orderId !== undefined && ours.ids.has(orderId)) return orderId;
  return (
    ours.byVenueId.get(venueOrderId) ??
    (sentAs === undefined ? undefined : ours.byVenueId.get(sentAs)) ??
    (fillId === undefined ? undefined : ours.byFillId?.get(fillId)) ??
    null
  );
}

/** For how long an unknown order or trade may still turn out to be this order's. */
function unsettledFor({ intent, venueOrderId }: Order): number {
  if (venueOrderId === null || intent.type.kind === 'market') return UNIDENTIFIED_MS;
  const mayGoOn = intent.type.kind === 'trigger' || intent.type.kind === 'trailing';
  return mayGoOn ? UNSETTLED_MS : Number.NEGATIVE_INFINITY;
}

/**
 * Our orders on the venue that an unknown order or trade without our id may be, or may have come
 * from. An order found resting closes if ours does; a trade does not say. Where orders keep our id
 * for life, only a trailing stop may go without one (Hyperliquid takes none for it); and only its
 * market order may have an id that is neither ours nor someone's (Pacifica makes one up).
 */
function possibleOwners(
  input: ReconcileInput,
  found: {
    readonly orderId: string | undefined;
    readonly market: AssetId;
    readonly side: OrderSide;
    readonly reduceOnly?: boolean;
  },
  at: Date | undefined,
): string[] {
  if (at === undefined) return [];
  const age = input.now.getTime() - at.getTime();
  return input.orders
    .filter((o) => {
      const { market, side, reduceOnly, type } = o.intent;
      if ((input.stableIds || found.orderId !== undefined) && type.kind !== 'trailing') return false;
      const waits = o.execution === 'native' && ON_THE_VENUE.has(o.status) && age <= unsettledFor(o);
      const same = market === found.market && side === found.side;
      return waits && same && (found.reduceOnly ?? reduceOnly) === reduceOnly;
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
  const listed = new Map<string, Set<string>>();
  const unknown: { readonly open: OpenVenueOrder; readonly owners: readonly string[] }[] = [];
  for (const open of input.open) {
    const owner = ownerOf(input.ours, open);
    if (owner === null) {
      unknown.push({ open, owners: possibleOwners(input, open, open.placedAt) });
      continue;
    }
    listed.set(owner, (listed.get(owner) ?? new Set()).add(open.venueOrderId));
    const order = byId.get(owner);
    if (order && (order.venueOrderId === null || WAITING_FOR_ANSWER.has(order.status))) {
      push(events, owner, { type: 'accepted', at: input.now, venueOrderId: open.venueOrderId });
    }
  }
  for (const [owner, ids] of listed) {
    const known = byId.get(owner)?.venueOrderId ?? null;
    const [now] = ids;
    // It was known by the id it was signed with until the venue gave it one (Arch).
    if (known !== null && now !== undefined && !ids.has(known)) {
      push(events, owner, { type: 'renumbered', at: input.now, venueOrderId: now });
    }
  }
  return {
    listed,
    unsettled: unknown.flatMap((u) => u.owners),
    foreignOrders: unknown.filter((u) => u.owners.length === 0).map((u) => u.open),
  };
}

/** Whose each fill is; a trade of no order may be of a stop that has just triggered, or of an order without an id. */
function ownedFills(input: ReconcileInput) {
  const read = input.fills.map((fill) => {
    const orderId = ownerOf(input.ours, fill, fill.id);
    const owners = orderId === null && fill.kind === 'trade' ? possibleOwners(input, fill, fill.at) : [];
    return { fill, orderId, owners };
  });
  return {
    unsettled: read.flatMap((r) => r.owners),
    fills: read.filter((r) => r.owners.length === 0).map(({ fill, orderId }): OwnedFill => ({ fill, orderId })),
  };
}

/** Fills: each one stored with its owner; ours move their order on, trades of no order are foreign. */
function readFills(input: ReconcileInput, byId: ReadonlyMap<string, Order>, events: Map<string, OrderEvent[]>) {
  const { fills, unsettled } = ownedFills(input);
  for (const { fill, orderId } of fills) {
    const order = orderId === null ? undefined : byId.get(orderId);
    if (!order) continue;
    // A fill says the order reached the venue, whatever the answer to its send was.
    if (order.venueOrderId === null && !events.get(order.id)?.some((e) => e.type === 'accepted')) {
      push(events, order.id, { type: 'accepted', at: input.now, venueOrderId: fill.venueOrderId });
    }
    push(events, order.id, { type: 'fill', at: fill.at, fill, ...(input.exactSizes ? {} : { aboutSize: true }) });
  }
  const foreignFills = fills.flatMap((f) => (f.orderId === null && f.fill.kind === 'trade' ? [f.fill] : []));
  return { fills, unsettled, foreignFills };
}

export function reconcile(input: ReconcileInput): Reconciliation {
  const byId = new Map(input.orders.map((o) => [o.id, o]));
  const events = new Map<string, OrderEvent[]>();
  const open = readOpen(input, byId, events);
  const { fills, unsettled, foreignFills } = readFills(input, byId, events);
  const maybeOwners = new Set([...open.unsettled, ...unsettled]);
  const lookups = input.orders
    .filter((o) => o.execution === 'native' && ON_THE_VENUE.has(o.status))
    .filter((o) => !open.listed.has(o.id) || maybeOwners.has(o.id))
    .map((o) => o.id);
  return { events, fills, lookups, foreignOrders: open.foreignOrders, foreignFills };
}
