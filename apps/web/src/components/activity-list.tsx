'use client';

import type { ActivityItem, ActivityKind, ActivityMovement, ActivityReward } from '@defigents/api-contract';
import { useState, type JSX } from 'react';
import { explorerTxUrl } from '@/lib/explorers.ts';
import { formatAmount, formatDateTime, formatPercent, shortAddress } from '@/lib/format.ts';
import { useMoney } from '@/lib/money.tsx';
import { TokenLogo } from './token-logo.tsx';
import { Badge, cn } from './ui.tsx';

const KIND_LABEL: Readonly<Record<ActivityKind, string>> = {
  send: 'Sent',
  receive: 'Received',
  swap: 'Swapped',
  contract: 'Contract call',
  failed: 'Failed',
  reward: 'Reward',
  stake: 'Staking',
  trade: 'Market trade',
  other: 'Other',
};

const KIND_ICON: Readonly<Record<ActivityKind, string>> = {
  send: '↑',
  receive: '↓',
  swap: '⇄',
  contract: '•',
  failed: '✕',
  reward: '+',
  stake: '◆',
  trade: '⇄',
  other: '•',
};

const REWARD_LABEL: Readonly<Record<ActivityReward, string>> = {
  delegation: 'Delegation reward',
  curation: 'Curation rewards',
  author: 'Author rewards',
  benefactor: 'Beneficiary rewards',
  producer: 'Witness rewards',
  interest: 'Savings interest',
};

/** Steem/Hive Power (VESTS): in for a power up, out for a power down. */
const isPower = (m: ActivityMovement): boolean => m.assetId.endsWith('/nai:000000037');

function stakeLabel(item: ActivityItem): string {
  const power = item.movements.find(isPower);
  if (power) return power.raw.startsWith('-') ? 'Power down' : 'Power up';
  return item.movements.some((m) => m.raw.startsWith('-')) ? 'Power up' : 'Staking';
}

/** What the row says it was: the kind, or the reward and the staking step when the chain tells them. */
function labelOf(item: ActivityItem): string {
  if (item.kind === 'reward' && item.reward) return REWARD_LABEL[item.reward];
  if (item.kind === 'stake') return stakeLabel(item);
  return KIND_LABEL[item.kind];
}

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

/**
 * Sent by someone else and moving nothing but tokens judged spam (or nothing at all: fake
 * transfers, NFT airdrops): marked when the spam is shown.
 */
const isSpam = (item: ActivityItem): boolean => item.fee === null && item.movements.every((m) => m.spam);

function iconTone(kind: ActivityKind): string {
  if (kind === 'failed') return 'bg-red-500/10 text-red-300';
  return kind === 'reward' ? 'bg-emerald-500/10 text-emerald-300' : 'bg-zinc-800 text-zinc-200';
}

/**
 * A swap measured today: what was received is worth now against what was given had it been kept
 * (the user's request of 2026-12-04). Green ahead, red behind; a click or a tap opens the figures.
 */
function SwapResult({ item }: Readonly<{ item: ActivityItem }>): JSX.Element | null {
  const money = useMoney();
  const [open, setOpen] = useState(false);
  const swap = item.swap;
  if (!swap) return null;
  const result = Number(swap.resultUsd);
  const kept = Number(swap.keptUsd);
  const pct = kept === 0 ? null : (result / kept) * 100;
  const rounded = pct === null ? 0 : Math.round(pct * 100) / 100;
  let tone = 'text-zinc-500';
  if (rounded > 0) tone = 'text-emerald-300';
  else if (rounded < 0) tone = 'text-red-300';
  let sign = '';
  if (rounded > 0) sign = '+';
  else if (rounded < 0) sign = '−';
  const given = item.movements
    .filter((m) => m.raw.startsWith('-') && !m.spam)
    .map((m) => m.symbol ?? '?')
    .join(' + ');
  return (
    <div className="text-right text-xs tabular-nums">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => {
          setOpen(!open);
        }}
        className={cn('rounded px-1 transition hover:bg-zinc-800', tone)}
      >
        Today {sign}
        {money.format(swap.resultUsd.replace('-', ''), 'fine')}
        {pct === null ? '' : ` (${sign}${formatPercent(String(Math.abs(rounded)))})`}
        <span className="text-zinc-500"> vs keeping {given}</span>
      </button>
      {open ? (
        <dl className="mt-1 space-y-0.5 text-zinc-500">
          {swap.thenUsd === null ? null : (
            <div>
              <dt className="inline">Given, worth when swapped: </dt>
              <dd className="inline text-zinc-300">{money.format(swap.thenUsd)}</dd>
            </div>
          )}
          <div>
            <dt className="inline">Given, if kept, worth now: </dt>
            <dd className="inline text-zinc-300">{money.format(swap.keptUsd)}</dd>
          </div>
          <div>
            <dt className="inline">Received, worth now: </dt>
            <dd className="inline text-zinc-300">{money.format(swap.receivedUsd)}</dd>
          </div>
        </dl>
      ) : null}
    </div>
  );
}

function ActivityRow({ item, showWallet }: Readonly<{ item: ActivityItem; showWallet: boolean }>): JSX.Element {
  const url = explorerTxUrl(item.chainId, item.hash, item.block);
  const preposition = item.kind === 'receive' || item.kind === 'reward' ? 'from' : 'with';
  const other = item.counterparty ? ` · ${preposition} ${shortAddress(item.counterparty)}` : '';
  return (
    <li className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 gap-y-1 py-3 sm:grid-cols-[auto_minmax(0,1fr)_auto]">
      <span
        aria-hidden
        className={cn('flex size-9 items-center justify-center rounded-full text-sm', iconTone(item.kind))}
      >
        {KIND_ICON[item.kind]}
      </span>
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-medium text-zinc-100">{labelOf(item)}</span>
          {item.reward ? <Badge>day total</Badge> : null}
          {isSpam(item) ? <Badge tone="bad">spam</Badge> : null}
          {item.complete ? null : <Badge>some amounts unverified</Badge>}
        </div>
        <div className="text-xs [overflow-wrap:anywhere] text-zinc-500 sm:truncate">
          {formatDateTime(item.ts)} · {item.chainName}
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
        <SwapResult item={item} />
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
