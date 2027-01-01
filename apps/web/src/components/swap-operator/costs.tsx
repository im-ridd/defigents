'use client';

import type { OwnSwapCostsResponse, OwnSwapCostView } from '@defigents/api-contract';
import { useState, type JSX } from 'react';
import { ListTable, ListTableFold } from '@/components/list-table.tsx';
import { RefreshError } from '@/components/refresh-error.tsx';
import { cn, Empty, Facts, Section, ShowMore, Stat } from '@/components/ui.tsx';
import { api } from '@/lib/api.ts';
import { explorerTxUrl } from '@/lib/explorers.ts';
import { formatDateTime, formatUsdFine, plural } from '@/lib/format.ts';
import {
  costTitle,
  hitchText,
  sentLines,
  signedCost,
  stageText,
  swappedThrough,
  type SentLine,
} from '@/lib/swap-costs.ts';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';

type Spent = OwnSwapCostView['spent'];

/** A loss is worth seeing at once; a gain of cents is not. */
const lossClass = ({ walletUsd }: Spent): string => (Number(walletUsd) < 0 ? 'text-warn' : 'text-ink');

function Totals({ totals, count }: Readonly<{ totals: Spent; count: number }>): JSX.Element {
  return (
    <div className="mb-4 grid grid-cols-2 gap-x-6 gap-y-5 sm:grid-cols-3 @3xl:grid-cols-5">
      <Stat compact label="Swaps" value={count} hint="The last ones, at most 100" />
      <Stat compact label="Network fees" value={formatUsdFine(totals.networkUsd)} hint="Whoever paid them" />
      <Stat compact label="Paid back" value={formatUsdFine(totals.backUsd)} hint="By the deposits" />
      <Stat
        compact
        label="Gas wallet"
        value={<span className={lossClass(totals)}>{signedCost(totals.walletUsd)}</span>}
        hint="Got back, less spent"
      />
      <Stat compact label="Our fee" value={formatUsdFine(totals.feeUsd)} hint="On top, in the same wallet" />
    </div>
  );
}

function SentRow({ line, chain }: Readonly<{ line: SentLine; chain: string }>): JSX.Element {
  const url = explorerTxUrl(chain, line.hash, '');
  return (
    <li className="flex items-baseline justify-between gap-4 py-2.5 text-sm">
      <span className="min-w-0">
        {url === undefined ? (
          <span className="text-ink">{line.label}</span>
        ) : (
          <a href={url} target="_blank" rel="noopener noreferrer" className="text-ink hover:underline">
            {line.label} <span className="text-accent">↗</span>
          </a>
        )}
        <span className={cn('block text-xs', line.wrong ? 'text-warn' : 'text-sub')}>{line.pace}</span>
      </span>
      <span className="shrink-0 text-ink tabular-nums">{line.cost}</span>
    </li>
  );
}

/** What held a swap up, and how it was said. */
function Hitches({ hitches }: Readonly<Pick<OwnSwapCostView, 'hitches'>>): JSX.Element | null {
  if (hitches.length === 0) return null;
  return (
    <div className="text-sm">
      <h3 className="font-medium text-ink">What held it up</h3>
      <ul className="mt-1 space-y-2">
        {hitches.map((hitch) => (
          <li key={`${hitch.step} ${hitch.reason}`}>
            <span className="text-warn">{hitchText(hitch)}</span>
            <span className="block text-xs break-words text-mute">{hitch.message}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function CostDetails({ swap }: Readonly<{ swap: OwnSwapCostView }>): JSX.Element {
  const { spent } = swap;
  return (
    <div className="grid items-start gap-x-8 gap-y-4 lg:grid-cols-2">
      <div>
        <h3 className="text-sm font-medium text-ink">{plural(swap.transactions.length, 'transaction')}</h3>
        <ul className="divide-y divide-line">
          {sentLines(swap).map((line) => (
            <SentRow key={line.key} line={line} chain={swap.chain} />
          ))}
        </ul>
      </div>
      <div className="space-y-4">
        <Facts
          rows={[
            { label: 'Network fees', value: formatUsdFine(spent.networkUsd) },
            { label: 'Gas sent and not used', value: formatUsdFine(spent.unusedUsd), hint: 'It stays at the address' },
            { label: 'Paid back by the deposit', value: formatUsdFine(spent.backUsd) },
            { label: 'Gas wallet', value: signedCost(spent.walletUsd), className: lossClass(spent) },
            { label: 'Our fee', value: formatUsdFine(spent.feeUsd) },
          ]}
        />
        {spent.complete ? null : <p className="text-xs text-sub">Some costs are still to be read.</p>}
        <Hitches hitches={swap.hitches} />
      </div>
    </div>
  );
}

const COLUMNS = '@xl:grid-cols-[minmax(0,1.9fr)_minmax(0,1.1fr)_5.5rem_5rem_0.75rem]';

function CostRow({ swap }: Readonly<{ swap: OwnSwapCostView }>): JSX.Element {
  const { spent } = swap;
  const title = costTitle(swap);
  const heldUp = swap.hitches.length > 0 ? 'Held up' : null;
  return (
    <ListTableFold columns={COLUMNS} label={title} details={<CostDetails swap={swap} />}>
      <div className="min-w-0">
        <p className="font-medium text-ink">{title}</p>
        <p className="text-xs text-mute">
          {[formatDateTime(swap.createdAt), swappedThrough(swap)].filter((part) => part !== null).join(' · ')}
          {swap.fromGasWallet ? ' · from the gas wallet' : ''}
        </p>
        <p className="text-xs text-sub @xl:hidden">
          {stageText(swap)}
          {heldUp === null ? null : <span className="text-warn"> · {heldUp}</span>}
        </p>
      </div>
      <p className="hidden min-w-0 text-ink @xl:block">
        {stageText(swap)}
        {heldUp === null ? null : <span className="block text-xs text-warn">{heldUp}</span>}
      </p>
      <p className="hidden text-right text-ink tabular-nums @xl:block">{formatUsdFine(spent.networkUsd)}</p>
      <p className={cn('text-right tabular-nums', lossClass(spent))}>{signedCost(spent.walletUsd)}</p>
    </ListTableFold>
  );
}

/** How many swaps show before the rest is asked for. */
const RECENT = 8;

function Costs({ data: { totals, swaps } }: Readonly<{ data: OwnSwapCostsResponse }>): JSX.Element {
  const [all, setAll] = useState(false);
  if (swaps.length === 0) return <Empty>No swap went through an address of ours yet.</Empty>;
  const listed = all ? swaps : swaps.slice(0, RECENT);
  return (
    <>
      <Totals totals={totals} count={swaps.length} />
      <ListTable
        columns={COLUMNS}
        head={[
          { label: 'Swap' },
          { label: 'How it went', align: 'left' },
          { label: 'Network fees' },
          { label: 'Gas wallet' },
          { label: '' },
        ]}
      >
        {listed.map((swap) => (
          <CostRow key={swap.id} swap={swap} />
        ))}
      </ListTable>
      <ShowMore
        hidden={swaps.length - listed.length}
        open={all}
        onToggle={() => {
          setAll(!all);
        }}
      />
    </>
  );
}

/** Whether we spend too much on the swaps we sign, and whether something gets stuck: every transaction and its cost. */
export function SwapCosts(): JSX.Element {
  const costs = useApiData(api.ownSwapCosts, cacheKey('own-swap-costs'));
  return (
    <Section title="What the swaps cost">
      <RefreshError requests={[costs]} className="mb-3" />
      {costs.data ? <Costs data={costs.data} /> : null}
      {costs.data === undefined && costs.error === undefined ? <Empty>Loading…</Empty> : null}
    </Section>
  );
}
