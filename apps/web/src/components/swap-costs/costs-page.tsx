'use client';

import type { OwnSwapCostsResponse, OwnSwapCostView } from '@defigents/api-contract';
import Link from 'next/link';
import type { JSX } from 'react';
import { Alert, cn, Empty, Facts, Fold, Folds, Page, Section, Stat } from '@/components/ui.tsx';
import { api } from '@/lib/api.ts';
import { explorerTxUrl } from '@/lib/explorers.ts';
import { formatDateTime, formatUsdFine, plural } from '@/lib/format.ts';
import { errorMessage } from '@/lib/passkeys.ts';
import { costTitle, hitchText, sentLines, signedCost, stageText, type SentLine } from '@/lib/swap-costs.ts';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';

type Spent = OwnSwapCostView['spent'];

/** A loss is worth seeing at once; a gain of cents is not. */
const lossClass = ({ walletUsd }: Spent): string | undefined => (Number(walletUsd) < 0 ? 'text-warn' : undefined);

function Totals({ totals, count }: Readonly<{ totals: Spent; count: number }>): JSX.Element {
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <Stat label="Swaps" value={count} hint="The last ones, at most 100" />
      <Stat label="Network fees" value={formatUsdFine(totals.networkUsd)} hint="Of every transaction, whoever paid" />
      <Stat label="Paid back" value={formatUsdFine(totals.backUsd)} hint="By the deposits, to the gas wallet" />
      <Stat
        label="Gas wallet"
        value={<span className={lossClass(totals)}>{signedCost(totals.walletUsd)}</span>}
        hint="What it got back, less what it spent"
      />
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

function SwapCost({ swap }: Readonly<{ swap: OwnSwapCostView }>): JSX.Element {
  const { spent, hitches } = swap;
  const parts = [formatDateTime(swap.createdAt), stageText(swap), `${formatUsdFine(spent.networkUsd)} of network fees`];
  if (swap.fromGasWallet) parts.push('from the gas wallet');
  return (
    <Fold
      bare
      title={costTitle(swap)}
      hint={
        <>
          {parts.join(' · ')}
          {hitches.length === 0 ? null : <span className="text-warn"> · held up</span>}
        </>
      }
    >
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
              {
                label: 'Gas sent and not used',
                value: formatUsdFine(spent.unusedUsd),
                hint: 'It stays at the address',
              },
              { label: 'Paid back by the deposit', value: formatUsdFine(spent.backUsd) },
              { label: 'Gas wallet', value: signedCost(spent.walletUsd), className: lossClass(spent) ?? 'text-ink' },
            ]}
          />
          {spent.complete ? null : <p className="text-xs text-sub">Some costs are still to be read.</p>}
          {hitches.length === 0 ? null : (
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
          )}
        </div>
      </div>
    </Fold>
  );
}

function Costs({ data: { totals, swaps } }: Readonly<{ data: OwnSwapCostsResponse }>): JSX.Element {
  if (swaps.length === 0) return <Empty>No swap went through an address of ours yet.</Empty>;
  return (
    <div className="space-y-8">
      <Totals totals={totals} count={swaps.length} />
      <Section
        title="Swaps"
        count={swaps.length}
        hint="Open one to see each transaction, how long it took and its cost."
      >
        <Folds>
          {swaps.map((swap) => (
            <SwapCost key={swap.id} swap={swap} />
          ))}
        </Folds>
      </Section>
    </div>
  );
}

/** Whether we spend too much on the swaps we sign, and whether something gets stuck. */
export function SwapCostsPage(): JSX.Element {
  const { data, error } = useApiData(api.ownSwapCosts, cacheKey('own-swap-costs'));
  return (
    <Page
      title="What our swaps cost"
      width="wide"
      actions={
        <Link href="/swap" className="py-1 text-sm text-accent hover:underline">
          Back to Swap
        </Link>
      }
    >
      {data ? <Costs data={data} /> : null}
      {error === undefined ? null : <Alert tone="error">{errorMessage(error)}</Alert>}
      {!data && error === undefined ? <Empty>Loading…</Empty> : null}
    </Page>
  );
}
