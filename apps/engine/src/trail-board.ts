import type { OpenVenueOrder, Order, TrailView } from '@defigents/core';

/**
 * Where the trailing stops a venue moves by itself are now (ADR 0058), for one wallet on it: the
 * reconciliation reads it with the open orders, the exits show it and the stop watch checks it. In
 * memory only: after a restart the next reconciliation fills it again.
 */
export class TrailBoard {
  #views: ReadonlyMap<string, TrailView> = new Map();

  /** The open orders just read: one no longer there is forgotten. */
  read(open: readonly OpenVenueOrder[]): void {
    this.#views = new Map(open.flatMap((o) => (o.trail === undefined ? [] : [[o.venueOrderId, o.trail] as const])));
  }

  of({ venueOrderId }: Pick<Order, 'venueOrderId'>): TrailView | undefined {
    return venueOrderId === null ? undefined : this.#views.get(venueOrderId);
  }
}
