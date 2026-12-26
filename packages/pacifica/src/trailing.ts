import {
  compareDecimals,
  decimal,
  PACIFICA,
  perpAssetId,
  type OpenVenueOrder,
  type OrderToFind,
  type VenueOrderView,
} from '@defigents/core';
import type { PacificaOrdersApi, RawTrailingStop } from './orders-api.ts';

/**
 * Pacifica's own trailing stops as the engine reads them (ADR 0058). Each is a strategy with an id of
 * the venue's; when it fires it leaves a market order with another, which its trades carry.
 */

const ZERO = decimal('0');
const FINISHED: ReadonlySet<string> = new Set(['completed', 'cancelled', 'expired', 'failed']);

export function openTrailingOf(raw: RawTrailingStop): OpenVenueOrder {
  const { params } = raw.definition;
  const { state } = raw;
  const follows = state?.activated === true;
  const level = follows ? (state.trigger ?? null) : null;
  return {
    venueOrderId: raw.strategy_id,
    status: 'open',
    reason: null,
    market: perpAssetId(PACIFICA, params.symbol),
    side: params.side === 'bid' ? 'buy' : 'sell',
    orderId: undefined,
    size: params.amount ?? ZERO,
    remaining: params.amount ?? ZERO,
    price: level ?? params.activation_price ?? ZERO,
    reduceOnly: params.reduce_only,
    placedAt: new Date(raw.created_at_ms),
    trail: { level, best: follows ? (state.anchor ?? null) : null },
  };
}

function viewOf(raw: RawTrailingStop, { intent }: OrderToFind): VenueOrderView {
  const venueOrderId = raw.strategy_id;
  const left = raw.owned_orders?.at(-1);
  const successor = left === undefined ? {} : { successorId: String(left.order_id) };
  if (!FINISHED.has(raw.lifecycle)) return { venueOrderId, status: 'open', reason: null, ...successor };
  if (raw.lifecycle !== 'completed') {
    // "cancelled" with no reason is a cancel asked for.
    const reason = raw.terminal_reason ?? (raw.lifecycle === 'cancelled' ? null : raw.lifecycle);
    return { venueOrderId, status: 'cancelled', reason, ...successor };
  }
  const filled = raw.state?.execution?.filled ?? null;
  return filled !== null && compareDecimals(filled, intent.size) < 0
    ? { venueOrderId, status: 'cancelled', reason: 'filled in part', ...successor }
    : { venueOrderId, status: 'filled', reason: null, ...successor };
}

function isLike(raw: RawTrailingStop, { intent }: OrderToFind): boolean {
  const { params } = raw.definition;
  const { type } = intent;
  if (type.kind !== 'trailing') return false;
  const { distance } = type;
  const sameDistance =
    distance.unit === 'bps'
      ? params.trail_bps === distance.value
      : !!params.trail_value && compareDecimals(params.trail_value, distance.value) === 0;
  return (
    sameDistance &&
    perpAssetId(PACIFICA, params.symbol) === intent.market &&
    params.side === (intent.side === 'buy' ? 'bid' : 'ask') &&
    !!params.amount &&
    compareDecimals(params.amount, intent.size) === 0
  );
}

/**
 * What became of one: by the venue's id, never "not found" once it gave it; before, the only one like
 * it created since it was sent (`since`, in milliseconds).
 */
export async function findTrailing(
  api: PacificaOrdersApi,
  account: string,
  order: OrderToFind,
  since: number,
): Promise<VenueOrderView | null> {
  const { venueOrderId } = order;
  if (venueOrderId !== null) {
    const raw = await api.trailingStop(account, venueOrderId);
    return raw === null ? { venueOrderId, status: 'open', reason: null } : viewOf(raw, order);
  }
  const isOurs = (raw: RawTrailingStop): boolean => raw.created_at_ms >= since && isLike(raw, order);
  const found = (await api.trailingStops(account)).find(isOurs) ?? (await api.pastTrailingStops(account)).find(isOurs);
  return found === undefined ? null : viewOf(found, order);
}
