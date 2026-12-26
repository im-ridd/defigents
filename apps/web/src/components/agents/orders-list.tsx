'use client';

import type { TradeOrderView } from '@defigents/api-contract';
import { useState, type JSX } from 'react';
import { Alert, Badge, cn, ShowMore } from '@/components/ui.tsx';
import { originLabel } from '@/lib/emergency.ts';
import { formatAmount, formatDay } from '@/lib/format.ts';
import { errorMessage } from '@/lib/passkeys.ts';
import {
  coinOf,
  endReason,
  groupOrders,
  isLive,
  isManaged,
  isMovable,
  latencyText,
  orderDetail,
  orderState,
  orderTypeLabel,
  trailKeeper,
  waitingPrice,
} from '@/lib/trade.ts';
import { MovePrice } from './move-price.tsx';

/** What can be done to a waiting order from the list. */
export interface OrderActions {
  cancel: (id: string) => Promise<void>;
  /** Another price: it asks for the passkey when the order opens a position. */
  move: (order: TradeOrderView, price: string) => Promise<void>;
}

const LINK = 'text-xs text-zinc-400 hover:text-zinc-100';

/** When it was placed, by whom, why it ended and how fast it went. */
function notesOf(order: TradeOrderView, carrier: TradeOrderView | undefined): string {
  const timing = latencyText(carrier ?? order);
  const timingNote = isManaged(order) ? `last stop: ${timing}` : timing;
  return [
    formatDay(order.createdAt, true),
    originLabel(order) ?? '',
    trailKeeper(order, carrier),
    endReason(order),
    timing === '' ? '' : timingNote,
  ]
    .filter((part) => part !== '')
    .join(' · ');
}

function OrderRow({
  order,
  carrier,
  movable,
  actions,
  onCancel,
}: Readonly<{
  order: TradeOrderView;
  /** For an exit the engine keeps: the latest stop or close it placed. */
  carrier: TradeOrderView | undefined;
  /** Its price can be changed. */
  movable: boolean;
  /** Absent where nothing can be done: a past order, a member who only reads. */
  actions: OrderActions | undefined;
  onCancel: (id: string) => void;
}>): JSX.Element {
  const [moving, setMoving] = useState(false);
  const state = orderState(order);
  const price = waitingPrice(order);
  const acting = actions !== undefined && isLive(order) && !order.cancelRequested;
  return (
    <li className="space-y-1 py-2 text-sm">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 space-y-0.5">
          <p className="text-zinc-100">
            <span className={cn('font-medium', order.side === 'buy' ? 'text-emerald-300' : 'text-red-300')}>
              {order.side === 'buy' ? 'Buy' : 'Sell'}
            </span>{' '}
            <span className="tabular-nums">
              {formatAmount(order.size)} {coinOf(order.market)}
            </span>{' '}
            <span className="text-zinc-400">
              · {orderTypeLabel(order)} {orderDetail(order)}
            </span>
          </p>
          <p className="text-xs text-zinc-500 tabular-nums">{notesOf(order, carrier)}</p>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1">
          <Badge tone={state.tone}>{state.label}</Badge>
          {acting ? (
            <span className="flex gap-3">
              {movable && !moving ? (
                <button
                  type="button"
                  className={LINK}
                  onClick={() => {
                    setMoving(true);
                  }}
                >
                  Edit
                </button>
              ) : null}
              <button
                type="button"
                className={LINK}
                onClick={() => {
                  onCancel(order.id);
                }}
              >
                Cancel
              </button>
            </span>
          ) : null}
        </div>
      </div>
      {acting && movable && moving && price !== null ? (
        <MovePrice
          price={price}
          passkey={!order.reduceOnly}
          onMove={(next) => actions.move(order, next)}
          onDone={() => {
            setMoving(false);
          }}
        />
      ) : null}
    </li>
  );
}

const PAST_SHOWN = 5;
/** What is over cannot be cancelled. */
const noCancel = (): void => undefined;

/** The orders that are over, folded to their number until asked for: the last ones first. */
function PastOrders({
  orders,
  carriers,
}: Readonly<{
  orders: readonly TradeOrderView[];
  carriers: ReadonlyMap<string, TradeOrderView>;
}>): JSX.Element {
  const [open, setOpen] = useState(false);
  const [all, setAll] = useState(false);
  const shown = all ? orders : orders.slice(0, PAST_SHOWN);
  return (
    <div>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => {
          setOpen((now) => !now);
        }}
        className="flex w-full items-center justify-between gap-3 py-2 text-xs font-medium tracking-wide text-zinc-400 uppercase hover:text-zinc-100"
      >
        Past orders ({orders.length})
        <span aria-hidden className={cn('text-base text-zinc-500 transition', open ? 'rotate-90' : '')}>
          ›
        </span>
      </button>
      {open ? (
        <>
          <ul className="divide-y divide-zinc-800 opacity-80">
            {shown.map((o) => (
              <OrderRow
                key={o.id}
                order={o}
                carrier={carriers.get(o.id)}
                movable={false}
                actions={undefined}
                onCancel={noCancel}
              />
            ))}
          </ul>
          <ShowMore
            hidden={orders.length - shown.length}
            open={all}
            onToggle={() => {
              setAll((now) => !now);
            }}
            what="orders"
          />
        </>
      ) : null}
    </div>
  );
}

/** The wallet's orders: the live ones, to move or cancel, then the ones done, folded. */
export function OrdersList({
  orders,
  actions,
}: Readonly<{
  orders: readonly TradeOrderView[];
  actions: OrderActions | undefined;
}>): JSX.Element {
  const [error, setError] = useState<string | null>(null);
  if (orders.length === 0) return <p className="text-sm text-zinc-500">No orders yet.</p>;
  const { rows, latestCarrier } = groupOrders(orders);
  const live = rows.filter(isLive);
  const past = rows.filter((o) => !isLive(o));
  const cancel = (id: string): void => {
    setError(null);
    actions?.cancel(id).catch((failure: unknown) => {
      setError(errorMessage(failure));
    });
  };
  return (
    <div className="space-y-2">
      {error ? <Alert tone="error">{error}</Alert> : null}
      {live.length > 0 ? (
        <ul className="divide-y divide-zinc-800">
          {live.map((o) => (
            <OrderRow
              key={o.id}
              order={o}
              carrier={latestCarrier.get(o.id)}
              movable={isMovable(o, orders)}
              actions={actions}
              onCancel={cancel}
            />
          ))}
        </ul>
      ) : (
        <p className="text-sm text-zinc-500">No open orders.</p>
      )}
      {past.length > 0 ? <PastOrders orders={past} carriers={latestCarrier} /> : null}
    </div>
  );
}
