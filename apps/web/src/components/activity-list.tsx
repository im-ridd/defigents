'use client';

import type { ActivityItem, ActivityKind, ActivityMovement } from '@defigents/api-contract';
import type { JSX } from 'react';
import { explorerTxUrl, isDailyTotal } from '@/lib/explorers.ts';
import { formatAmount, formatDay, shortAddress } from '@/lib/format.ts';
import { TokenLogo } from './token-logo.tsx';
import { Badge, cn } from './ui.tsx';

const KIND_LABEL: Readonly<Record<ActivityKind, string>> = {
  send: 'Sent',
  receive: 'Received',
  swap: 'Swapped',
  contract: 'Contract call',
  failed: 'Failed',
};

const KIND_ICON: Readonly<Record<ActivityKind, string>> = {
  send: '↑',
  receive: '↓',
  swap: '⇄',
  contract: '•',
  failed: '✕',
};

function MovementLine({ movement }: Readonly<{ movement: ActivityMovement }>): JSX.Element {
  const out = movement.raw.startsWith('-');
  const symbol = movement.symbol ?? '?';
  const amount = movement.amount === null ? '?' : formatAmount(movement.amount.replace('-', ''));
  return (
    <div className="flex items-center justify-end gap-2">
      <span className={cn('text-sm tabular-nums', out ? 'text-zinc-200' : 'text-emerald-300')}>
        {out ? '−' : '+'}
        {amount} {symbol}
      </span>
      <TokenLogo url={movement.logoUrl} symbol={movement.symbol} load={!movement.spam} />
    </div>
  );
}

function ActivityRow({ item, showWallet }: Readonly<{ item: ActivityItem; showWallet: boolean }>): JSX.Element {
  const url = explorerTxUrl(item.chainId, item.hash, item.block);
  const title = isDailyTotal(item.hash) ? 'Witness rewards (day)' : KIND_LABEL[item.kind];
  const preposition = item.kind === 'receive' ? 'from' : 'with';
  const other = item.counterparty ? ` · ${preposition} ${shortAddress(item.counterparty)}` : '';
  return (
    <li className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 gap-y-1 py-3 sm:grid-cols-[auto_minmax(0,1fr)_auto]">
      <span
        aria-hidden
        className={cn(
          'flex size-9 items-center justify-center rounded-full text-sm',
          item.kind === 'failed' ? 'bg-red-500/10 text-red-300' : 'bg-zinc-800 text-zinc-200',
        )}
      >
        {KIND_ICON[item.kind]}
      </span>
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-medium text-zinc-100">{title}</span>
          {item.complete ? null : <Badge>native amount unverified</Badge>}
        </div>
        <div className="truncate text-xs text-zinc-500">
          {formatDay(item.ts, true)} · {item.chainName}
          {showWallet ? ` · ${item.walletLabel}` : ''}
          {other}
          {url ? (
            <>
              {' · '}
              <a href={url} target="_blank" rel="noreferrer" className="hover:text-zinc-200 hover:underline">
                view
              </a>
            </>
          ) : null}
        </div>
      </div>
      <div className="col-start-2 space-y-1 sm:col-start-auto">
        {item.movements.map((m) => (
          <MovementLine key={m.assetId} movement={m} />
        ))}
        {item.fee ? (
          <div className="text-right text-xs tabular-nums text-zinc-500">
            fee {formatAmount(item.fee.amount)} {item.fee.symbol ?? ''}
          </div>
        ) : null}
      </div>
    </li>
  );
}

/** Transactions, newest first: what each one moved in and out of the wallet. */
export function ActivityList({
  items,
  showWallet,
}: Readonly<{ items: readonly ActivityItem[]; showWallet: boolean }>): JSX.Element {
  if (items.length === 0) return <p className="text-sm text-zinc-500">No transactions yet.</p>;
  return (
    <ul className="divide-y divide-zinc-800">
      {items.map((item) => (
        <ActivityRow key={`${item.walletId}-${item.chainId}-${item.hash}`} item={item} showWallet={showWallet} />
      ))}
    </ul>
  );
}
