'use client';

import type { ClosedPositionView, TradeHistoryResponse } from '@defigents/api-contract';
import { useState, type JSX } from 'react';
import { ListTable, ListTableItem, type ColumnTitle } from '@/components/list-table.tsx';
import { Alert, cn, Empty, ShowMore } from '@/components/ui.tsx';
import { formatAmount, formatDateTime, formatDay, formatPrice, formatUsd, formatUsdFine } from '@/lib/format.ts';
import { errorMessage } from '@/lib/passkeys.ts';
import { CAUSE_LABELS, closedRoe, heldFor } from '@/lib/perp-history.ts';
import { signedPercent } from '@/lib/pnl.ts';
import { coinOf } from '@/lib/trade.ts';
import { useApiData } from '@/lib/use-api-data.ts';
import { useReloadOnChange } from '@/lib/use-reload-on-change.ts';
import type { VenueApi } from '@/lib/venue-api.ts';
import { SideBadge } from './perp-row.tsx';

/** Closed positions shown before "Show more". */
const FIRST_SHOWN = 10;

function signedUsd(value: string): string {
  const amount = Number(value);
  return `${amount > 0 ? '+' : ''}${formatUsd(value)}`;
}

/** Small amounts (fees, funding of a small trade) with their digits: "-$0.002", not "-$0.00". */
function signedFine(value: string): string {
  const amount = Number(value);
  return `${amount > 0 ? '+' : ''}${formatUsdFine(value)}`;
}

function toneOf(value: string): string {
  const amount = Number(value);
  if (amount === 0) return 'text-sub';
  return amount > 0 ? 'text-gain' : 'text-loss';
}

/** The results of every closed position: net, how many, how many won, what fees and funding took. */
function Totals({ totals }: Readonly<{ totals: TradeHistoryResponse['totals'] }>): JSX.Element {
  return (
    <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-1">
      <div>
        <p className="text-sm text-sub">Realized, after fees and funding</p>
        <p className={cn('text-xl font-medium tabular-nums', toneOf(totals.net))}>{signedUsd(totals.net)}</p>
      </div>
      <p className="text-xs text-sub tabular-nums sm:text-right">
        {totals.count} closed · {totals.wins} in profit
        <span className="block text-mute">
          PnL {signedFine(totals.pnl)} · fees {formatUsdFine(totals.fees)} · funding {signedFine(totals.funding)}
        </span>
      </p>
    </div>
  );
}

const COLUMNS =
  '@xl:grid-cols-[minmax(0,1fr)_9.25rem_8.5rem_4.75rem] @min-[47rem]:grid-cols-[minmax(0,1fr)_11rem_10rem_6rem]';
const MIDDLE = 'hidden @xl:block text-right tabular-nums text-ink';
const UNDER = 'block text-xs text-sub';
const HEAD: readonly ColumnTitle[] = [
  { label: 'Position' },
  { label: 'Entry to exit' },
  { label: 'When' },
  { label: 'Result' },
];

/** One closed position, as perp DEXes list them: side, prices, result and how it ended. */
function ClosedRow({ position }: Readonly<{ position: ClosedPositionView }>): JSX.Element {
  const roe = closedRoe(position);
  const coin = coinOf(position.market);
  const prices = `${formatPrice(position.entryPrice)} → ${formatPrice(position.exitPrice)}`;
  const size = `${formatAmount(position.size)} ${coin}`;
  const cause = CAUSE_LABELS[position.cause];
  const when = formatDay(position.closedAt, true);
  const held = `held ${heldFor(position.openedAt, position.closedAt)}`;
  return (
    <ListTableItem columns={COLUMNS}>
      <div className="min-w-0">
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 font-medium text-ink">
          {coin}
          <SideBadge side={position.side} leverage={position.leverage} />
        </p>
        <p className="mt-0.5 text-xs text-sub tabular-nums @xl:hidden">
          {size} · {prices}
          <span className="block text-mute">
            {cause} · {when}
          </span>
        </p>
      </div>
      <span className={MIDDLE}>
        {prices}
        <span className={UNDER}>{size}</span>
      </span>
      <span className={MIDDLE} title={formatDateTime(position.closedAt)}>
        {when}
        <span className={UNDER}>{cause}</span>
      </span>
      <span className={cn('self-start text-right tabular-nums @xl:self-auto', toneOf(position.net))}>
        <span className="font-medium">{signedUsd(position.net)}</span>
        {roe === null ? null : (
          <span className="block text-xs" title="On the margin put in">
            {signedPercent(roe)}
          </span>
        )}
      </span>
      <p className="col-span-full text-xs text-mute tabular-nums">
        PnL {signedFine(position.pnl)} · fees {formatUsdFine(position.fees)} · funding {signedFine(position.funding)} ·{' '}
        {held}
      </p>
    </ListTableItem>
  );
}

/**
 * The perp account's closed positions (Agents 3-10e), the latest first, with the totals on top. Read
 * again when the open positions change: a close shows up here a moment later.
 */
export function PerpHistory({
  calls,
  openPositions,
}: Readonly<{ calls: VenueApi; openPositions: number | undefined }>): JSX.Element {
  const history = useApiData(calls.history, calls.key('history'));
  const [all, setAll] = useState(false);
  useReloadOnChange(openPositions, history.reload);
  if (history.error !== undefined && !history.data) return <Alert tone="error">{errorMessage(history.error)}</Alert>;
  if (!history.data) return <p className="text-sm text-mute">Loading…</p>;
  const { positions, totals } = history.data;
  if (positions.length === 0) return <Empty>No closed positions yet.</Empty>;
  const shown = all ? positions : positions.slice(0, FIRST_SHOWN);
  return (
    <div className="space-y-4">
      <Totals totals={totals} />
      <ListTable columns={COLUMNS} head={HEAD}>
        {shown.map((p) => (
          <ClosedRow key={`${p.market} ${p.closedAt}`} position={p} />
        ))}
      </ListTable>
      <ShowMore
        hidden={positions.length - shown.length}
        open={all}
        onToggle={() => {
          setAll((open) => !open);
        }}
        what="positions"
      />
    </div>
  );
}
