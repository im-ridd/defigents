'use client';

import type { ActivityItem, ActivityKind, ActivityMovement, ActivityReward } from '@defigents/api-contract';
import { useState, type JSX, type ReactNode } from 'react';
import { groupByDay, momentName } from '@/lib/days.ts';
import { explorerTxUrl } from '@/lib/explorers.ts';
import { formatAmount, formatPercent, formatTime, shortAddress } from '@/lib/format.ts';
import { useMoney } from '@/lib/money.tsx';
import { Badge, cn, Empty } from './ui.tsx';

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

/** What entered or left: what came in is a gain, what was given for it steps back. */
function MovementLine({ movement, exchanged }: Readonly<{ movement: ActivityMovement; exchanged: boolean }>) {
  const out = movement.raw.startsWith('-');
  const amount = movement.amount === null ? '?' : formatAmount(movement.amount.replace('-', ''));
  let tone = 'text-gain';
  if (out) tone = exchanged ? 'text-sub' : 'text-ink';
  return (
    <div className={cn('tabular-nums', tone)}>
      {out ? '−' : '+'}
      {amount} {movement.symbol ?? '?'}
    </div>
  );
}

/**
 * Sent by someone else and moving nothing but tokens judged spam (or nothing at all: fake
 * transfers, NFT airdrops): marked when the spam is shown.
 */
const isSpam = (item: ActivityItem): boolean => item.fee === null && item.movements.every((m) => m.spam);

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
  let tone = 'text-mute';
  if (rounded > 0) tone = 'text-gain';
  else if (rounded < 0) tone = 'text-loss';
  let sign = '';
  if (rounded > 0) sign = '+';
  else if (rounded < 0) sign = '−';
  const given = item.movements
    .filter((m) => m.raw.startsWith('-') && !m.spam)
    .map((m) => m.symbol ?? '?')
    .join(' + ');
  return (
    <div className="col-span-2 mt-1 text-xs tabular-nums @5xl:col-start-2">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => {
          setOpen(!open);
        }}
        className={cn('-mx-1 rounded px-1 text-left transition hover:bg-strong', tone)}
      >
        Today {sign}
        {money.format(swap.resultUsd.replace('-', ''), 'fine')}
        {pct === null ? '' : ` (${sign}${formatPercent(String(Math.abs(rounded)))})`}
        <span className="text-mute"> vs keeping {given}</span>
      </button>
      {open ? (
        <dl className="mt-1 space-y-0.5 text-mute">
          {swap.thenUsd === null ? null : (
            <div>
              <dt className="inline">Given, worth when swapped: </dt>
              <dd className="inline text-sub">{money.format(swap.thenUsd)}</dd>
            </div>
          )}
          <div>
            <dt className="inline">Given, if kept, worth now: </dt>
            <dd className="inline text-sub">{money.format(swap.keptUsd)}</dd>
          </div>
          <div>
            <dt className="inline">Received, worth now: </dt>
            <dd className="inline text-sub">{money.format(swap.receivedUsd)}</dd>
          </div>
        </dl>
      ) : null}
    </div>
  );
}

const PREPOSITION: Partial<Record<ActivityKind, string>> = { receive: 'from', reward: 'from' };

/** Where, with whom, at what cost and when, each under the one of the row above. */
const DETAIL_COLUMNS = {
  all: 'grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(9.5rem,1.2fr)_minmax(8.5rem,1.2fr)_6.5rem]',
  oneWallet: 'grid-cols-[minmax(0,1fr)_minmax(9.5rem,1.2fr)_minmax(8.5rem,1.2fr)_6.5rem]',
} as const;

function ExplorerLink({ url }: Readonly<{ url: string }>): JSX.Element {
  return (
    <a href={url} target="_blank" rel="noreferrer" className="hover:text-ink hover:underline">
      view
    </a>
  );
}

/** Where, when, with whom and at what cost: one line that wraps on phones, columns where the list is wide. */
function RowDetails({
  item,
  showWallet,
  when,
}: Readonly<{ item: ActivityItem; showWallet: boolean; when: string }>): JSX.Element {
  const url = explorerTxUrl(item.chainId, item.hash, item.block);
  const party = item.counterparty ? `${PREPOSITION[item.kind] ?? 'with'} ${shortAddress(item.counterparty)}` : '';
  const fee = item.fee ? `fee ${formatAmount(item.fee.amount)} ${item.fee.symbol ?? ''}`.trimEnd() : '';
  const wallet = showWallet ? item.walletLabel : '';
  const link = url ? (
    <>
      {' · '}
      <ExplorerLink url={url} />
    </>
  ) : null;
  return (
    <>
      <p className="mt-0.5 text-xs [overflow-wrap:anywhere] text-mute @5xl:hidden">
        {[wallet, item.chainName, when, party, fee].filter((part) => part !== '').join(' · ')}
        {link}
      </p>
      <div
        className={cn(
          'hidden gap-x-4 text-xs [overflow-wrap:anywhere] text-mute @5xl:grid',
          showWallet ? DETAIL_COLUMNS.all : DETAIL_COLUMNS.oneWallet,
        )}
      >
        {showWallet ? <span className="text-sub">{wallet}</span> : null}
        <span>{item.chainName}</span>
        <span>{party}</span>
        <span>{fee}</span>
        <span className="tabular-nums">
          {when}
          {link}
        </span>
      </div>
    </>
  );
}

/**
 * The frame of a row: what it was, what it moved, and under them where and when; between the two
 * where the list is wide (an `@container` of its own).
 */
export function EntryRow({
  label,
  amounts,
  tall,
  details,
  children,
}: Readonly<{
  label: ReactNode;
  amounts: ReactNode;
  /** More than one amount. */
  tall: boolean;
  details: ReactNode;
  children?: ReactNode;
}>): JSX.Element {
  return (
    <li className="grid grid-cols-[minmax(0,1fr)_fit-content(60%)] gap-x-4 py-3 text-sm @5xl:grid-cols-[11.5rem_minmax(0,1fr)_11rem] @7xl:grid-cols-[13rem_minmax(0,1fr)_14rem] @5xl:items-baseline">
      <div className="flex min-w-0 flex-wrap items-center gap-2">{label}</div>
      <div
        className={cn(
          'min-w-0 space-y-0.5 text-right [overflow-wrap:anywhere] @5xl:col-start-3 @5xl:row-span-1 @5xl:row-start-1',
          tall && 'row-span-2',
        )}
      >
        {amounts}
      </div>
      {/* Under one amount the details have the whole width; beside several, the column of the label. */}
      <div className={cn('@5xl:col-span-1 @5xl:col-start-2 @5xl:row-start-1', !tall && 'col-span-2')}>{details}</div>
      {children}
    </li>
  );
}

/** One transaction; `children` is what else is known of it, under the row. */
export function ActivityRow({
  item,
  showWallet,
  when,
  children,
}: Readonly<{ item: ActivityItem; showWallet: boolean; when: string; children?: ReactNode }>): JSX.Element {
  const isOut = (m: ActivityMovement): boolean => m.raw.startsWith('-');
  const exchanged = item.movements.some(isOut) && !item.movements.every(isOut);
  return (
    <EntryRow
      label={
        <>
          <span className={cn('font-medium', item.kind === 'failed' ? 'text-loss' : 'text-ink')}>{labelOf(item)}</span>
          {item.reward ? <Badge>day total</Badge> : null}
          {isSpam(item) ? <Badge tone="bad">spam</Badge> : null}
          {item.complete ? null : <Badge>some amounts unverified</Badge>}
        </>
      }
      amounts={item.movements.map((m) => (
        <MovementLine key={m.assetId} movement={m} exchanged={exchanged} />
      ))}
      tall={item.movements.length > 1}
      details={<RowDetails item={item} showWallet={showWallet} when={when} />}
    >
      {children}
      <SwapResult item={item} />
    </EntryRow>
  );
}

function Rows({
  items,
  showWallet,
  whenOf,
}: Readonly<{ items: readonly ActivityItem[]; showWallet: boolean; whenOf: (ts: string) => string }>): JSX.Element {
  return (
    <ul className="divide-y divide-line">
      {items.map((item) => (
        <ActivityRow
          key={`${item.walletId}-${item.chainId}-${item.hash}`}
          item={item}
          showWallet={showWallet}
          when={whenOf(item.ts)}
        />
      ))}
    </ul>
  );
}

/**
 * Transactions, newest first: what each one moved in and out of the wallet. A long list goes under
 * the names of its days (`byDay`), a short one says the day on each row.
 */
export function ActivityList({
  items,
  showWallet,
  byDay = false,
  empty = 'No transactions yet.',
}: Readonly<{ items: readonly ActivityItem[]; showWallet: boolean; byDay?: boolean; empty?: string }>): JSX.Element {
  const [now] = useState(() => new Date());
  if (items.length === 0) return <Empty>{empty}</Empty>;
  if (!byDay) return <Rows items={items} showWallet={showWallet} whenOf={(ts) => momentName(ts, now)} />;
  return (
    <div className="@container space-y-6">
      {groupByDay(items, now).map((day) => (
        <section key={day.name}>
          <h3 className="border-b border-line pb-2 text-sm text-sub">{day.name}</h3>
          <Rows items={day.items} showWallet={showWallet} whenOf={formatTime} />
        </section>
      ))}
    </div>
  );
}
