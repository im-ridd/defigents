'use client';

import type { JSX } from 'react';
import { ListTable, type ColumnTitle } from '@/components/list-table.tsx';
import { Badge, cn, Empty, Section } from '@/components/ui.tsx';
import { formatAmount, formatPrice, formatUsd } from '@/lib/format.ts';
import type { Money } from '@/lib/money.tsx';
import type { OpenRow, OpenTotals, WaitingRow } from '@/lib/open-perps.ts';
import { signed, signedPercent, tone } from '@/lib/pnl.ts';
import { PerpRow, SideBadge } from './perp-row.tsx';
import { ExitsLine, StopToTarget } from './stop-to-target.tsx';

/** Position, price, exits and profit where there is some room; its size and the liquidation too where they fit. */
const COLUMNS =
  '@xl:grid-cols-[minmax(0,1fr)_6.25rem_13rem_5.5rem] @min-[47rem]:grid-cols-[minmax(0,1fr)_6rem_6.5rem_minmax(12rem,1fr)_6rem_6rem]';
const MIDDLE = 'hidden @xl:block';
const WIDE = 'hidden @min-[47rem]:block';
const HEAD: readonly ColumnTitle[] = [
  { label: 'Position' },
  { label: 'Size', className: WIDE },
  { label: 'Price now' },
  { label: 'From stop to target', align: 'left', className: 'pl-3' },
  { label: 'Liquidation', className: WIDE },
  { label: 'PnL' },
];

const FIGURE = 'text-right tabular-nums';
const UNDER = 'block text-xs text-sub';

function Liquidation({
  liquidation,
  label = '',
}: Readonly<{ liquidation: NonNullable<OpenRow['liquidation']>; label?: string }>): JSX.Element {
  return (
    <span className={liquidation.near ? 'text-warn' : undefined}>
      {label}
      {liquidation.distance.toFixed(1)}% away
    </span>
  );
}

function PositionRow({ row, money }: Readonly<{ row: OpenRow; money: Money }>): JSX.Element {
  const { position, liquidation, exits, mark, coin } = row;
  const pnl = money.convert(position.unrealizedPnl);
  return (
    <PerpRow
      row={row}
      columns={COLUMNS}
      coin={coin}
      badge={<SideBadge side={position.side} leverage={position.leverage} />}
      note={
        <p className="mt-0.5 text-xs text-sub tabular-nums @min-[47rem]:hidden">
          {formatUsd(position.value)}
          {exits === undefined ? null : (
            <span className="@xl:hidden">
              {' '}
              · <ExitsLine exits={exits} />
            </span>
          )}
          {liquidation === null ? null : (
            <>
              {' '}
              · <Liquidation liquidation={liquidation} label="Liq. " />
            </>
          )}
        </p>
      }
    >
      <span className={cn(WIDE, FIGURE, 'text-ink')}>
        {formatUsd(position.value)}
        <span className={UNDER}>
          {formatAmount(position.size)} {coin}
        </span>
      </span>
      <span className={cn(MIDDLE, FIGURE, 'text-ink')}>
        {mark === null ? '—' : formatPrice(mark)}
        {position.entryPrice === null ? null : <span className={UNDER}>from {formatPrice(position.entryPrice)}</span>}
      </span>
      <StopToTarget row={row} className={cn(MIDDLE, 'pl-3')} />
      <span className={cn(WIDE, FIGURE, 'text-sub')}>
        {liquidation === null ? '—' : <Liquidation liquidation={liquidation} />}
      </span>
      <span className={cn(FIGURE, tone(pnl))}>
        <span className="font-medium">{signed(pnl, money, 'fine')}</span>
        <span className="block text-xs">{signedPercent(row.roePercent)}</span>
      </span>
    </PerpRow>
  );
}

/** An order that waits for its price to open a position: the same columns, as far as they make sense. */
function OrderRow({ row }: Readonly<{ row: WaitingRow }>): JSX.Element {
  const { order, coin, price } = row;
  const size = `${formatAmount(order.size)} ${coin}`;
  return (
    <PerpRow
      row={row}
      columns={COLUMNS}
      coin={coin}
      badge={<Badge>{order.side === 'buy' ? 'Buy limit' : 'Sell limit'}</Badge>}
      note={<p className="mt-0.5 text-xs text-sub tabular-nums @min-[47rem]:hidden">{size}</p>}
    >
      <span className={cn(WIDE, FIGURE, 'text-ink')}>
        {formatUsd(String(Number(order.size) * Number(price)))}
        <span className={UNDER}>{size}</span>
      </span>
      <span className={MIDDLE} />
      <span className={cn(MIDDLE, 'pl-3 text-xs text-sub tabular-nums')}>Opens at {formatPrice(price)}</span>
      <span className={WIDE} />
      <span className={cn(FIGURE, 'text-ink')}>
        <span className="font-medium @xl:hidden">{formatPrice(price)}</span>
        <span className={UNDER}>waiting</span>
      </span>
    </PerpRow>
  );
}

function emptyText({ known, missing }: OpenTotals): string | undefined {
  if (known === undefined) return 'Reading the exchanges…';
  return missing.length === 0 ? 'No open positions.' : undefined;
}

/** The positions of every managed wallet on every exchange, then the limit orders that wait to open one. */
export function OpenPositions({
  rows,
  waiting,
  totals,
  money,
}: Readonly<{
  rows: readonly OpenRow[];
  waiting: readonly WaitingRow[];
  totals: OpenTotals;
  money: Money;
}>): JSX.Element {
  const none = rows.length + waiting.length === 0;
  const empty = none ? emptyText(totals) : undefined;
  return (
    <Section title="Open positions">
      {empty === undefined ? null : <Empty>{empty}</Empty>}
      {none ? null : (
        <ListTable columns={COLUMNS} head={HEAD}>
          {rows.map((row) => (
            <PositionRow key={row.key} row={row} money={money} />
          ))}
          {waiting.map((row) => (
            <OrderRow key={row.key} row={row} />
          ))}
        </ListTable>
      )}
      {totals.missing.length === 0 ? null : (
        <p className="mt-2 text-xs text-warn">Cannot be read right now: {totals.missing.join(', ')}.</p>
      )}
    </Section>
  );
}
