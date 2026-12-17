import type { ClosedPositionCause, TradeHistoryResponse, TradeOrderView } from '@defigents/api-contract';
import {
  addDecimals,
  compareDecimals,
  decimal,
  sumDecimals,
  type AssetId,
  type ClosedPosition,
  type FillKind,
  type HistoryFill,
  type HistoryFunding,
} from '@defigents/core';
import type { FillRow, FundingRow } from './trading-repository.ts';

/**
 * The History tab of a wallet's perp account (Agents 3-10e): its closed positions rebuilt from the
 * fills, each with how it ended, read from the order of its last fill.
 */

/** Closed positions listed; the totals count all of them. */
export const HISTORY_SHOWN = 100;

const MANAGED_CAUSES: ReadonlySet<ClosedPositionCause> = new Set(['trailing', 'breakeven', 'time-exit']);

function fillKind(kind: string): FillKind {
  return kind === 'liquidation' || kind === 'adl' ? kind : 'trade';
}

export function historyFills(rows: readonly FillRow[]): HistoryFill[] {
  return rows.map((row) => ({
    id: row.fillId,
    market: row.market as AssetId,
    side: row.side === 'sell' ? 'sell' : 'buy',
    size: decimal(row.size),
    price: decimal(row.price),
    fee: decimal(row.fee),
    at: row.at,
    orderId: row.orderId ?? undefined,
    kind: fillKind(row.kind),
    closedPnl: decimal(row.closedPnl),
  }));
}

export function historyFunding(rows: readonly FundingRow[]): HistoryFunding[] {
  return rows.map((row) => ({ market: row.market as AssetId, at: row.at, amount: decimal(row.amount) }));
}

/** What an order's type says of the way it closed a position: each type is a cause of its own. */
function causeOfType(type: TradeOrderView['type']): ClosedPositionCause {
  return type;
}

/**
 * How a position ended: the venue's own close (liquidation, auto-deleveraging), a flatten or the
 * guard, the exit the engine kept (trailing, break-even, closing time: their stop or market order is
 * managed by them), or the kind of the closing order itself.
 */
export function causeOf(
  closed: Pick<ClosedPosition, 'closingKind' | 'closingOrderId'>,
  orders: ReadonlyMap<string, TradeOrderView>,
): ClosedPositionCause {
  if (closed.closingKind !== 'trade') return closed.closingKind;
  const order = closed.closingOrderId === undefined ? undefined : orders.get(closed.closingOrderId);
  if (!order) return 'other';
  // A live bot's orders close like the user's: by their type (Agents 4-7).
  if (order.origin === 'flatten' || order.origin === 'guard') return order.origin;
  const manager = order.managedBy === null ? undefined : orders.get(order.managedBy);
  const managed = manager ? causeOfType(manager.type) : 'other';
  return MANAGED_CAUSES.has(managed) ? managed : causeOfType(order.type);
}

/** The orders the history needs to name: those of the first and last fills, and their managers. */
export function namedOrders(closed: readonly ClosedPosition[]): string[] {
  return [...new Set(closed.flatMap((c) => [c.openingOrderId, c.closingOrderId].filter((id) => id !== undefined)))];
}

export function historyResponse(
  closed: readonly ClosedPosition[],
  orders: ReadonlyMap<string, TradeOrderView>,
): TradeHistoryResponse {
  const zero = decimal('0');
  return {
    positions: closed.slice(0, HISTORY_SHOWN).map((c) => ({
      market: c.market,
      side: c.side,
      size: c.size,
      entryPrice: c.entryPrice,
      exitPrice: c.exitPrice,
      leverage: (c.openingOrderId === undefined ? undefined : orders.get(c.openingOrderId))?.leverage ?? null,
      openedAt: c.openedAt.toISOString(),
      closedAt: c.closedAt.toISOString(),
      pnl: c.pnl,
      fees: c.fees,
      funding: c.funding,
      net: c.net,
      cause: causeOf(c, orders),
    })),
    totals: {
      count: closed.length,
      wins: closed.filter((c) => compareDecimals(c.net, zero) > 0).length,
      pnl: sumDecimals(closed.map((c) => c.pnl)),
      fees: sumDecimals(closed.map((c) => c.fees)),
      funding: sumDecimals(closed.map((c) => c.funding)),
      net: closed.reduce((sum, c) => addDecimals(sum, c.net), zero),
    },
  };
}
