'use client';

import type { ManagedWalletView } from '@defigents/api-contract';
import { useState, type JSX } from 'react';
import { ListTable, type ColumnTitle } from '@/components/list-table.tsx';
import { cn, Empty, ShowMore } from '@/components/ui.tsx';
import { formatDay, formatPrice, formatUsd } from '@/lib/format.ts';
import type { Money } from '@/lib/money.tsx';
import { CAUSE_LABELS, closedRoe, type ClosedRow } from '@/lib/perp-history.ts';
import { signed, signedPercent, tone } from '@/lib/pnl.ts';
import { coinOf } from '@/lib/trade.ts';
import { useRecentCloses } from '@/lib/use-recent-closes.ts';
import { PerpRow, SideBadge } from './perp-row.tsx';

/** Shown before asking for the others. */
const LATEST = 5;

const COLUMNS =
  '@xl:grid-cols-[minmax(0,1fr)_9.25rem_7.25rem_4.75rem] @min-[47rem]:grid-cols-[minmax(0,1fr)_11rem_9rem_6rem]';
const MIDDLE = 'hidden @xl:block';
const HEAD: readonly ColumnTitle[] = [
  { label: 'Position' },
  { label: 'Entry to exit' },
  { label: 'When' },
  { label: 'Result' },
];

function CloseRow({ row, money }: Readonly<{ row: ClosedRow; money: Money }>): JSX.Element {
  const { position } = row;
  const net = money.convert(position.net);
  const roe = closedRoe(position);
  const prices = `${formatPrice(position.entryPrice)} → ${formatPrice(position.exitPrice)}`;
  const when = formatDay(position.closedAt, true);
  const cause = CAUSE_LABELS[position.cause];
  return (
    <PerpRow
      row={row}
      columns={COLUMNS}
      coin={coinOf(position.market)}
      badge={<SideBadge side={position.side} leverage={position.leverage} />}
      note={
        <p className="mt-0.5 text-xs text-sub tabular-nums @xl:hidden">
          {prices}
          <span className="block text-mute">
            {cause} · {when}
          </span>
        </p>
      }
    >
      <span className={cn(MIDDLE, 'text-right tabular-nums text-ink')}>
        {prices}
        <span className="block text-xs text-sub">
          {formatUsd(String(Number(position.size) * Number(position.entryPrice)))}
        </span>
      </span>
      <span className={cn(MIDDLE, 'text-right tabular-nums text-ink')}>
        {when}
        <span className="block text-xs text-sub">{cause}</span>
      </span>
      <span className={cn('text-right tabular-nums', tone(net))}>
        <span className="font-medium">{signed(net, money, 'fine')}</span>
        {roe === null ? null : <span className="block text-xs">{signedPercent(roe)}</span>}
      </span>
    </PerpRow>
  );
}

/** The positions the managed wallets closed last, on every exchange, each with what it left after its costs. */
export function RecentCloses({
  tenantId,
  wallets,
  money,
  openPositions,
}: Readonly<{
  tenantId: string;
  wallets: readonly ManagedWalletView[];
  money: Money;
  /** How many are open: once it changes, one may have closed. */
  openPositions: number | undefined;
}>): JSX.Element {
  const { rows, loading, missing } = useRecentCloses(tenantId, wallets, openPositions);
  const [all, setAll] = useState(false);
  const shown = all ? rows : rows.slice(0, LATEST);
  const empty = loading ? 'Loading…' : 'No closed positions yet.';
  return (
    <div>
      {rows.length === 0 && (loading || missing.length === 0) ? <Empty>{empty}</Empty> : null}
      {rows.length === 0 ? null : (
        <ListTable columns={COLUMNS} head={HEAD}>
          {shown.map((row) => (
            <CloseRow key={row.key} row={row} money={money} />
          ))}
        </ListTable>
      )}
      <ShowMore
        hidden={rows.length - shown.length}
        open={all}
        onToggle={() => {
          setAll(!all);
        }}
      />
      {missing.length === 0 ? null : (
        <p className="mt-2 text-xs text-warn">Cannot be read right now: {missing.join(', ')}.</p>
      )}
    </div>
  );
}
