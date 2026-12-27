'use client';

import type { ManagedWalletView } from '@defigents/api-contract';
import { useState, type JSX } from 'react';
import { Badge, cn, ShowMore } from '@/components/ui.tsx';
import { formatDay, formatPrice } from '@/lib/format.ts';
import type { Money } from '@/lib/money.tsx';
import { CAUSE_LABELS, closedRoe, type ClosedRow } from '@/lib/perp-history.ts';
import { signed, signedPercent, tone } from '@/lib/pnl.ts';
import { coinOf } from '@/lib/trade.ts';
import { useRecentCloses } from '@/lib/use-recent-closes.ts';
import { PerpRow } from './perp-row.tsx';

/** Shown before asking for the others. */
const LATEST = 5;

function CloseRow({ row, money }: Readonly<{ row: ClosedRow; money: Money }>): JSX.Element {
  const { position } = row;
  const long = position.side === 'long';
  const net = money.convert(position.net);
  const roe = closedRoe(position);
  return (
    <PerpRow
      row={row}
      title={
        <>
          {coinOf(position.market)}
          <Badge tone={long ? 'good' : 'bad'}>
            {long ? 'Long' : 'Short'}
            {position.leverage === null ? '' : ` ${String(position.leverage)}x`}
          </Badge>
        </>
      }
      figure={
        <>
          <span className={cn('block font-semibold', tone(net))}>{signed(net, money, 'fine')}</span>
          {roe === null ? null : <span className={cn('block text-xs', tone(net))}>{signedPercent(roe)}</span>}
        </>
      }
    >
      <span className="block truncate">
        {formatPrice(position.entryPrice)} → {formatPrice(position.exitPrice)} · {row.wallet.name}
      </span>
      <span className="block text-zinc-500">
        {CAUSE_LABELS[position.cause]} · {formatDay(position.closedAt, true)}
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
      {rows.length === 0 && (loading || missing.length === 0) ? (
        <p className="py-6 text-center text-sm text-zinc-500">{empty}</p>
      ) : null}
      <ul className="divide-y divide-zinc-800">
        {shown.map((row) => (
          <CloseRow key={row.key} row={row} money={money} />
        ))}
      </ul>
      <ShowMore
        hidden={rows.length - shown.length}
        open={all}
        onToggle={() => {
          setAll(!all);
        }}
      />
      {missing.length === 0 ? null : (
        <p className="mt-2 text-xs text-amber-300">Cannot be read right now: {missing.join(', ')}.</p>
      )}
    </div>
  );
}
