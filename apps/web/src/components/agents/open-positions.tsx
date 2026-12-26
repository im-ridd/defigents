'use client';

import Link from 'next/link';
import type { JSX, ReactNode } from 'react';
import { Badge, Card, cn } from '@/components/ui.tsx';
import { agentHref } from '@/lib/agents-view.ts';
import { formatAmount, formatPrice, formatUsd } from '@/lib/format.ts';
import type { Money } from '@/lib/money.tsx';
import type { ExitMark, OpenRow, OpenTotals, WaitingRow } from '@/lib/open-perps.ts';
import { useShowVenue } from '@/lib/perp-choice.ts';
import { signed, signedPercent, tone } from '@/lib/pnl.ts';
import { VenueLogo } from './look.tsx';

/** A row that opens the wallet's page on its account there: the exchange, two lines, a figure on the right. */
function PerpRow({
  row,
  title,
  figure,
  children,
}: Readonly<{
  row: Pick<OpenRow, 'wallet' | 'venue'>;
  title: ReactNode;
  figure: ReactNode;
  children: ReactNode;
}>): JSX.Element {
  const show = useShowVenue();
  return (
    <li>
      <Link
        href={agentHref(row.wallet.id)}
        onClick={() => {
          show(row.venue.slug);
        }}
        className="flex items-center gap-3 py-3 hover:opacity-80"
      >
        <VenueLogo slug={row.venue.slug} />
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-2 font-medium text-zinc-100">{title}</span>
          <span className="mt-0.5 block text-xs text-zinc-400 tabular-nums">{children}</span>
        </span>
        <span className="shrink-0 text-right tabular-nums">{figure}</span>
      </Link>
    </li>
  );
}

const whereText = ({ wallet, venue }: Pick<OpenRow, 'wallet' | 'venue'>): string => `${wallet.name} · ${venue.name}`;

function exitText(label: string, exit: Exclude<ExitMark, 'none'>): string {
  return `${label} ${exit.price === null ? 'on' : formatPrice(exit.price)}`;
}

/** What protects the position: its stop and take profit, or that it has no stop. */
function Exits({ exits }: Readonly<{ exits: OpenRow['exits'] }>): JSX.Element | null {
  if (exits === undefined) return null;
  const { stop, target } = exits;
  return (
    <>
      {stop === 'none' ? <span className="text-amber-300">No stop loss</span> : exitText('SL', stop)}
      {target === 'none' ? null : ` · ${exitText('TP', target)}`}
    </>
  );
}

function PositionRow({ row, money }: Readonly<{ row: OpenRow; money: Money }>): JSX.Element {
  const { position, liquidation, exits } = row;
  const long = position.side === 'long';
  const pnl = money.convert(position.unrealizedPnl);
  const leverage = position.leverage === null ? '' : ` ${position.leverage}x`;
  return (
    <PerpRow
      row={row}
      title={
        <>
          {row.coin}
          <Badge tone={long ? 'good' : 'bad'}>
            {long ? 'Long' : 'Short'}
            {leverage}
          </Badge>
        </>
      }
      figure={
        <>
          <span className={cn('block font-semibold', tone(pnl))}>{signed(pnl, money, 'fine')}</span>
          <span className={cn('block text-xs', tone(pnl))}>{signedPercent(row.roePercent)}</span>
        </>
      }
    >
      <span className="block truncate">
        {formatUsd(position.value)} · {whereText(row)}
      </span>
      <span className="block">
        <Exits exits={exits} />
        {liquidation === null ? null : (
          <span className={liquidation.near ? 'text-amber-300' : undefined}>
            {exits === undefined ? '' : ' · '}Liq. {liquidation.distance.toFixed(1)}% away
          </span>
        )}
      </span>
    </PerpRow>
  );
}

function OrderRow({ row }: Readonly<{ row: WaitingRow }>): JSX.Element {
  const { order } = row;
  return (
    <PerpRow
      row={row}
      title={
        <>
          {row.coin}
          <Badge>{order.side === 'buy' ? 'Buy limit' : 'Sell limit'}</Badge>
        </>
      }
      figure={
        <>
          <span className="block font-medium text-zinc-100">{formatPrice(row.price)}</span>
          <span className="block text-xs text-zinc-400">waiting</span>
        </>
      }
    >
      <span className="block truncate">
        {formatAmount(order.size)} {row.coin} · {whereText(row)}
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
  const empty = rows.length + waiting.length === 0 ? emptyText(totals) : undefined;
  return (
    <Card title="Open positions">
      {empty === undefined ? null : <p className="text-sm text-zinc-400">{empty}</p>}
      <ul className="divide-y divide-zinc-800">
        {rows.map((row) => (
          <PositionRow key={row.key} row={row} money={money} />
        ))}
        {waiting.map((row) => (
          <OrderRow key={row.key} row={row} />
        ))}
      </ul>
      {totals.missing.length === 0 ? null : (
        <p className="mt-2 text-xs text-amber-300">Cannot be read right now: {totals.missing.join(', ')}.</p>
      )}
    </Card>
  );
}
