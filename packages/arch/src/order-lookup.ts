import type { OrderToFind, VenueOrderView } from '@defigents/core';
import type { ArchExchange } from './exchange.ts';
import type { ArchMarkets } from './markets.ts';
import { openOrdersOf, PastBook, signedId, type RawPastOrder } from './orders.ts';

/** Why the exchange ended an order by itself, for people. */
const REASONS: ReadonlyMap<string, string> = new Map([
  ['insufficient_margin', 'not enough margin when its price came'],
  ['reduce_only', 'nothing was left to close'],
  ['liquidated', 'the position was liquidated'],
]);
const EXIT = /^(n\d+):(?:tp|sl)$/;

function viewOf(row: RawPastOrder, venueOrderId: string): VenueOrderView {
  switch (row.state) {
    case 'filled':
      return row.filled < row.lots
        ? { venueOrderId, status: 'cancelled', reason: 'filled for the position that was left' }
        : { venueOrderId, status: 'filled', reason: null };
    case 'cancelled':
      return { venueOrderId, status: 'cancelled', reason: null };
    case 'expired':
      return { venueOrderId, status: 'expired', reason: null };
    default: {
      const reason = REASONS.get(row.state);
      // Resting, triggered, or a state never seen, which says nothing: it is looked up again.
      if (reason === undefined) return { venueOrderId, status: 'open', reason: null };
      return { venueOrderId, status: 'cancelled', reason };
    }
  }
}

/** The id it goes by from now on, next to the one we knew it by. */
function under(known: string | null, view: VenueOrderView): VenueOrderView {
  if (known === null || known === view.venueOrderId) return view;
  return { ...view, venueOrderId: known, successorId: view.venueOrderId };
}

/**
 * What became of an order of ours on Arch (ADR 0060): among the open ones, then among the finished ones
 * the exchange still remembers, about twelve hours of them. It is told by the id the exchange gave it, or
 * by the number it was signed with.
 */
export class OrderLookup {
  readonly #exchange: Pick<ArchExchange, 'account' | 'pastOrders' | 'fills'>;
  readonly #markets: ArchMarkets;

  constructor(exchange: Pick<ArchExchange, 'account' | 'pastOrders' | 'fills'>, markets: ArchMarkets) {
    this.#exchange = exchange;
    this.#markets = markets;
  }

  async find(account: string, { venueOrderId, sentAs }: OrderToFind): Promise<VenueOrderView | null> {
    // The finished ones are read last: an order that ends in between is there.
    const [trading, book] = await Promise.all([this.#exchange.account(account), this.#markets.book()]);
    const open = openOrdersOf(trading?.orders ?? [], book);
    const resting =
      open.find((o) => o.venueOrderId === venueOrderId) ?? open.find((o) => sentAs && o.sentAs === sentAs);
    if (resting) return under(venueOrderId, { venueOrderId: resting.venueOrderId, status: 'open', reason: null });
    const [rows, fills] = await Promise.all([this.#exchange.pastOrders(account), this.#exchange.fills(account)]);
    const past = new PastBook(rows, fills);
    const row =
      rows.find((r) => r.id !== null && String(r.id) === venueOrderId) ??
      rows.find((r) => sentAs && past.sentAs(r) === sentAs);
    if (row) return under(venueOrderId, viewOf(row, row.id === null ? signedId(row.nonce ?? '') : String(row.id)));
    if (sentAs && this.#entryIsOver(sentAs, rows)) {
      return { venueOrderId: venueOrderId ?? sentAs, status: 'cancelled', reason: 'its entry did not fill' };
    }
    if (venueOrderId === null) return null;
    // It was there, it is over, and the exchange has forgotten how: its trades may still say.
    const traded = fills.some((f) => f.order_id !== null && String(f.order_id) === venueOrderId);
    return traded
      ? { venueOrderId, status: 'filled', reason: null }
      : { venueOrderId, status: 'cancelled', reason: 'Arch no longer lists it' };
  }

  /** An exit goes with its entry when that ends without a trade. */
  #entryIsOver(sentAs: string, rows: readonly RawPastOrder[]): boolean {
    const entry = EXIT.exec(sentAs)?.[1];
    if (entry === undefined) return false;
    const row = rows.find((r) => r.nonce && signedId(r.nonce) === entry);
    return row?.filled === 0n && viewOf(row, entry).status !== 'open';
  }
}
