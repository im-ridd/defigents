'use client';

import type { TraderMove } from '@defigents/api-contract';
import Link from 'next/link';
import type { JSX } from 'react';
import { explorerTxUrl } from '@/lib/explorers.ts';
import { formatAgo, formatAmount, formatDay } from '@/lib/format.ts';
import { useMoney } from '@/lib/money.tsx';
import { signed, tone } from '@/lib/pnl.ts';
import { groupMoves, moveTitle, moveTone, traderHref, type MoveGroup } from '@/lib/smart-money.ts';
import { TokenLogo } from '../token-logo.tsx';
import { cn } from '../ui.tsx';

const TONES = {
  up: 'text-emerald-300',
  down: 'text-red-300',
  neutral: 'text-zinc-200',
} as const;

function moveLink(move: TraderMove): string | undefined {
  if (move.hash === null) return undefined;
  if (move.source.startsWith('eip155:')) return explorerTxUrl(move.source, move.hash, '');
  return `https://app.hyperliquid.xyz/explorer/tx/${move.hash}`;
}

function MoveRow({ group, showTrader }: Readonly<{ group: MoveGroup; showTrader: boolean }>): JSX.Element {
  const money = useMoney();
  const { move, count } = group;
  const url = moveLink(move);
  const symbol = move.symbol ?? '?';
  const quantity = formatAmount(group.quantity.replace('-', ''));
  const pnl = group.realizedPnl === null ? null : money.convert(group.realizedPnl);
  const when = count > 1 ? `${formatDay(group.since, true)} – ${formatDay(move.ts, true)}` : formatDay(move.ts, true);
  return (
    <li className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 py-3">
      <TokenLogo url={move.logoUrl} symbol={symbol} />
      <div className="min-w-0">
        <p className="truncate font-medium text-zinc-100">
          <span className={TONES[moveTone(move)]}>{moveTitle(move)}</span> {symbol}
        </p>
        <p className="truncate text-xs text-zinc-500">
          {showTrader ? (
            <>
              <Link href={traderHref(move.address)} className="text-zinc-300 hover:underline">
                {move.label}
              </Link>
              {' · '}
            </>
          ) : null}
          <span title={when}>{formatAgo(move.ts)}</span>
          {count > 1 ? ` · ${String(count)} fills` : ''} · {move.sourceName}
          {url ? (
            <>
              {' · '}
              <a href={url} target="_blank" rel="noreferrer" className="hover:text-zinc-200 hover:underline">
                view
              </a>
            </>
          ) : null}
        </p>
      </div>
      <div className="text-right tabular-nums">
        <p className="text-sm text-zinc-100">
          {group.approximate ? <span title="Valued at a later price than the moment of the move">≈ </span> : null}
          {money.format(group.valueUsd)}
        </p>
        <p className="text-xs text-zinc-500">
          <span className="hidden sm:inline">
            {quantity} {symbol}
          </span>
          {pnl !== null && pnl !== 0 ? (
            <span className={cn('sm:ml-2', tone(pnl))}>PnL {signed(pnl, money)}</span>
          ) : null}
        </p>
      </div>
    </li>
  );
}

/** Moves of followed wallets, newest first; the fills of one order on one row. */
export function MoveList({
  moves,
  showTrader,
}: Readonly<{ moves: readonly TraderMove[]; showTrader: boolean }>): JSX.Element {
  return (
    <ul className="divide-y divide-zinc-800">
      {groupMoves(moves).map((g) => (
        <MoveRow
          key={`${g.move.followedId}-${g.move.source}-${g.move.ts}-${g.move.asset}-${g.move.kind}-${g.move.hash ?? ''}`}
          group={g}
          showTrader={showTrader}
        />
      ))}
    </ul>
  );
}
