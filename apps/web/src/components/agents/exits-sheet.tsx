'use client';

import type { ProtectPositionBody, TradeOrderView, VenueMarketView, VenuePositionView } from '@defigents/api-contract';
import { useState, type JSX } from 'react';
import { Sheet } from '@/components/sheet.tsx';
import { Alert, Button } from '@/components/ui.tsx';
import { emptyExits, exitsOf, hasExits, type ExitDraft } from '@/lib/exit-draft.ts';
import { formatAmount, formatPrice } from '@/lib/format.ts';
import { errorMessage } from '@/lib/passkeys.ts';
import { closedShares, linkedExits, positionFrame, type LinkedExit } from '@/lib/position.ts';
import { coinOf } from '@/lib/trade.ts';
import type { PerpVenue } from '@/lib/venues.ts';
import { ExitLine } from './exit-line.tsx';
import { ExitFields } from './exits.tsx';
import { MovePrice } from './move-price.tsx';

/** What the sheet can do: none of it asks for the passkey, for it only reduces the position. */
export interface ExitActions {
  add: (body: ProtectPositionBody) => Promise<void>;
  move: (orderId: string, price: string) => Promise<void>;
  remove: (orderId: string) => Promise<void>;
}

const LINK = 'text-xs text-zinc-400 hover:text-zinc-100 disabled:opacity-50';

/** An exit set now, with its price to change and its cross. */
function ActiveExit({
  exit,
  coin,
  actions,
}: Readonly<{ exit: LinkedExit; coin: string; actions: ExitActions }>): JSX.Element {
  const [moving, setMoving] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const remove = (): void => {
    setBusy(true);
    setError(null);
    actions
      .remove(exit.id)
      .catch((failure: unknown) => {
        setError(errorMessage(failure));
      })
      .finally(() => {
        setBusy(false);
      });
  };
  return (
    <li className="space-y-1 py-2 text-sm">
      <ExitLine exit={exit} />
      <div className="flex items-center justify-between gap-3">
        <span className="text-xs text-zinc-500 tabular-nums">
          {exit.idle ? 'The ones before it already close everything' : `Closes ${formatAmount(exit.size)} ${coin}`}
        </span>
        <span className="flex gap-4">
          {exit.movable && !moving ? (
            <button
              type="button"
              className={LINK}
              onClick={() => {
                setMoving(true);
              }}
            >
              Edit price
            </button>
          ) : null}
          <button type="button" className={LINK} disabled={busy} onClick={remove}>
            Remove
          </button>
        </span>
      </div>
      {moving && exit.price !== null ? (
        <MovePrice
          price={exit.price}
          passkey={false}
          onMove={(price) => actions.move(exit.id, price)}
          onDone={() => {
            setMoving(false);
          }}
        />
      ) : null}
      {error ? <Alert tone="error">{error}</Alert> : null}
    </li>
  );
}

function StopWarning({ stop }: Readonly<{ stop: number }>): JSX.Element | null {
  if (stop >= 100) return null;
  return (
    <p className="text-xs text-amber-300">
      {stop === 0 ? 'This position has no stop.' : `${String(100 - stop)}% of this position has no stop.`}
    </p>
  );
}

/** The share a new exit starts with: what the ones set now leave, or everything. */
const leftOf = (closed: number, whole: boolean): number => (closed < 100 && !whole ? 100 - closed : 100);

/** The position in one line: its size, where it started, the price now. */
function PositionLine({
  position,
  now,
}: Readonly<{ position: VenuePositionView; now: number | undefined }>): JSX.Element {
  return (
    <p className="text-sm text-zinc-400 tabular-nums">
      {formatAmount(position.size)} {coinOf(position.market)}
      {position.entryPrice === null ? '' : ` from ${formatPrice(position.entryPrice)}`}
      {now === undefined ? '' : ` · now ${formatPrice(String(now))}`}
    </p>
  );
}

/**
 * The take profits and stops of an open position (Agents 3-7a, 8-4d): the ones set now, to move or
 * remove, and new ones to add. They only reduce it: no passkey, allowed while the wallet is paused.
 */
export function ExitsSheet({
  venue,
  position,
  market,
  orders,
  onClose,
  actions,
}: Readonly<{
  venue: PerpVenue;
  position: VenuePositionView;
  market: VenueMarketView | undefined;
  orders: readonly TradeOrderView[];
  onClose: () => void;
  actions: ExitActions;
}>): JSX.Element {
  /** Null until something is typed: the fields then start from the shares still open. */
  const [typed, setTyped] = useState<ExitDraft | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const coin = coinOf(position.market);
  const exits = linkedExits(position, orders);
  const closed = closedShares(position, exits);
  const whole = venue.wholePositions;
  const draft = typed ?? emptyExits(leftOf(closed.target, whole), leftOf(closed.stop, whole));
  const frame = positionFrame(position, market);
  const checked =
    frame === null ? { problem: 'This market has no price right now' } : exitsOf(draft, frame, new Date());
  const body = 'value' in checked ? checked.value : null;
  const problem = 'problem' in checked ? checked.problem : undefined;
  const submit = (): void => {
    if (body === null) return;
    setBusy(true);
    setError(null);
    actions
      .add({ market: position.market, ...body })
      .then(() => {
        setTyped(null);
      })
      .catch((failure: unknown) => {
        setError(errorMessage(failure));
      })
      .finally(() => {
        setBusy(false);
      });
  };
  return (
    <Sheet open onClose={onClose} title={`TP / SL · ${coin} ${position.side}`}>
      <div className="space-y-4">
        <PositionLine position={position} now={frame?.now} />
        <section className="space-y-1">
          <h3 className="text-xs font-medium tracking-wide text-zinc-500 uppercase">Set now</h3>
          {exits.length === 0 ? null : (
            <ul className="divide-y divide-zinc-800">
              {exits.map((exit) => (
                <ActiveExit key={exit.id} exit={exit} coin={coin} actions={actions} />
              ))}
            </ul>
          )}
          <StopWarning stop={closed.stop} />
        </section>
        <section className="space-y-3 border-t border-zinc-800 pt-4">
          <h3 className="text-xs font-medium tracking-wide text-zinc-500 uppercase">Add</h3>
          <ExitFields
            venueName={venue.name}
            whole={whole}
            coin={coin}
            frame={frame}
            covered={closed.stop}
            draft={draft}
            onChange={(change) => {
              setTyped({ ...draft, ...change });
            }}
          />
          {problem ? <Alert tone="warning">{problem}</Alert> : null}
          {error ? <Alert tone="error">{error}</Alert> : null}
          <Button className="w-full" busy={busy} disabled={body === null || !hasExits(body)} onClick={submit}>
            Add to the position
          </Button>
          <p className="text-center text-xs text-zinc-500">
            No passkey needed: these only close the position. They also work while the wallet is paused.
          </p>
        </section>
      </div>
    </Sheet>
  );
}
