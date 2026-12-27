import type { TradeOrderView, VenuePositionView } from '@defigents/api-contract';
import type { JSX } from 'react';
import { sharesOfTicket, sharesTogether, type ClosedShares, type CombinedPosition } from '@/lib/combined-position.ts';
import { formatAmount, formatPrice } from '@/lib/format.ts';
import { closedShares, growing, linkedExits } from '@/lib/position.ts';
import type { TicketOutcome } from '@/lib/ticket-outcome.ts';
import { coinOf, type TicketDraft } from '@/lib/trade.ts';

/** The position a new order joins, as it would be with the order in it. */

const SIDE_NAME = { long: 'Long', short: 'Short' } as const;

const CHANGE: Readonly<Record<CombinedPosition['change'], string>> = {
  added: 'It adds to your open position: one position, at the average price.',
  reduced: 'It goes against your open position: it only makes it smaller.',
  closed: 'It goes against your open position and closes it.',
  flipped: 'It is larger than your open position: it closes it and opens the rest the other way.',
};

/** Which part of the position would be left out by the exits, those held and those of the order. */
function CoverNote({ shares }: Readonly<{ shares: ClosedShares }>): JSX.Element | null {
  const { stop, target } = shares;
  const lines: string[] = [];
  if (stop === 0) lines.push('The position would have no stop.');
  else if (stop < 100) lines.push(`${String(100 - stop)}% of the position would have no stop.`);
  if (target > 0 && target < 100) lines.push(`${String(100 - target)}% would have no take profit.`);
  if (lines.length === 0) return null;
  return (
    <p className="mt-2 text-xs text-amber-300">
      {lines.join(' ')} Exits keep the size they were set for: add what is missing here, for this order, or from the
      position afterwards.
    </p>
  );
}

/** Which of the exits held also close what the order adds. */
function grownExits({ target, stop }: Readonly<{ target: boolean; stop: boolean }>): string {
  if (target && stop) return 'take profit and stop';
  return target ? 'take profit' : 'stop';
}

function Row({ label, value, now }: Readonly<{ label: string; value: string; now: string }>): JSX.Element {
  return (
    <div className="contents">
      <dt className="text-zinc-400">{label}</dt>
      <dd className="text-right text-zinc-500 tabular-nums">{now}</dd>
      <dd className="text-right text-zinc-100 tabular-nums">{value}</dd>
    </div>
  );
}

const priceText = (value: string | number | null): string => (value === null ? '—' : formatPrice(String(value)));

export function CombinedBlock({
  position,
  combined,
  orders,
  draft,
  outcome,
}: Readonly<{
  /** Undefined without one on the market. */
  position: VenuePositionView | undefined;
  /** Null while the order has no size or price. */
  combined: CombinedPosition | null;
  orders: readonly TradeOrderView[];
  draft: TicketDraft;
  outcome: TicketOutcome | null;
}>): JSX.Element | null {
  if (!position || !combined || !outcome) return null;
  const coin = coinOf(position.market);
  const exits = linkedExits(position, orders);
  const grows = growing(exits);
  const added = combined.change === 'added';
  const shares = added
    ? sharesTogether(
        { size: Number(position.size), closed: closedShares(position, exits), grows },
        { size: Number(draft.size), closed: sharesOfTicket(outcome, draft.exits) },
      )
    : null;
  return (
    <div className="rounded-lg bg-zinc-950/60 px-3 py-2 text-sm">
      <p className="text-xs text-zinc-400">{CHANGE[combined.change]}</p>
      {combined.change === 'closed' ? null : (
        <dl className="mt-2 grid grid-cols-3 gap-x-3 gap-y-1">
          <Row label={coin} now="Now" value={draft.type === 'limit' ? 'Once filled' : 'After'} />
          <Row
            label="Position"
            now={`${SIDE_NAME[position.side]} ${formatAmount(position.size)}`}
            value={`${SIDE_NAME[combined.side]} ${formatAmount(String(combined.size))}`}
          />
          <Row label="Entry" now={priceText(position.entryPrice)} value={priceText(combined.entry)} />
          <Row
            label="Liquidation ≈"
            now={priceText(position.liquidationPrice)}
            value={priceText(combined.liquidation)}
          />
        </dl>
      )}
      {added && (grows.target || grows.stop) ? (
        <p className="mt-2 text-xs text-zinc-400">
          The {grownExits(grows)} you set for all of the position will close this order too.
        </p>
      ) : null}
      {shares === null ? null : <CoverNote shares={shares} />}
    </div>
  );
}
