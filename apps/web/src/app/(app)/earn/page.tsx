'use client';

import type { EarnSource, HistoryRange } from '@defigents/api-contract';
import { Suspense, useCallback, useState, type JSX } from 'react';
import { DailyBars, toBars } from '@/components/daily-bars.tsx';
import { PositionCard } from '@/components/position-card.tsx';
import { Alert, Card, cn, Page } from '@/components/ui.tsx';
import { api } from '@/lib/api.ts';
import { formatAmount, formatDate, formatUsd } from '@/lib/format.ts';
import { errorMessage } from '@/lib/passkeys.ts';
import { useSession } from '@/lib/session.tsx';
import { useApiData } from '@/lib/use-api-data.ts';
import { useSelectedWallet } from '@/lib/wallet-scope.ts';

const RANGES: { value: HistoryRange; label: string }[] = [
  { value: '7d', label: '7D' },
  { value: '30d', label: '30D' },
  { value: '90d', label: '90D' },
  { value: '1y', label: '1Y' },
  { value: 'all', label: 'All' },
];

const TYPE_LABEL: Readonly<Record<string, string>> = {
  author: 'Author rewards',
  curation: 'Curation rewards',
  benefactor: 'Beneficiary rewards',
  producer: 'Witness rewards',
  interest: 'Savings interest',
};

function SourceRow({ source }: Readonly<{ source: EarnSource }>): JSX.Element {
  return (
    <li className="flex items-start justify-between gap-4 border-t border-zinc-800 py-3 first:border-t-0">
      <div className="min-w-0">
        <p className="font-medium text-zinc-100">{TYPE_LABEL[source.type] ?? source.type}</p>
        <p className="text-xs text-zinc-500">{source.chainName}</p>
      </div>
      <div className="text-right">
        <p className="font-medium tabular-nums text-zinc-100">
          {source.valueUsd === null ? 'No price' : formatUsd(source.valueUsd)}
        </p>
        <p className="text-xs tabular-nums text-zinc-500">
          {source.amounts.map((a) => `${formatAmount(a.amount)} ${a.symbol ?? ''}`.trim()).join(' · ')}
        </p>
      </div>
    </li>
  );
}

function Earn(): JSX.Element {
  const { tenant } = useSession();
  const walletId = useSelectedWallet();
  const [range, setRange] = useState<HistoryRange>('30d');
  const load = useCallback(
    () => (tenant ? api.earn(tenant.id, { walletId, range }) : Promise.resolve(undefined)),
    [tenant, walletId, range],
  );
  const earn = useApiData(load);
  const loadPositions = useCallback(
    () => (tenant ? api.positions(tenant.id, { walletId }) : Promise.resolve(undefined)),
    [tenant, walletId],
  );
  const positions = useApiData(loadPositions);
  const failure = earn.error ?? positions.error;
  if (failure !== undefined) return <Alert tone="error">{errorMessage(failure)}</Alert>;
  const data = earn.data;
  return (
    <Page
      title="Earn"
      width="wide"
      description="Rewards your wallets earned: staking, curation, witness rewards and interest, valued at the price of the day they came in."
      actions={
        <div role="group" aria-label="Period" className="flex gap-1 rounded-lg bg-zinc-950/60 p-1">
          {RANGES.map((r) => (
            <button
              key={r.value}
              type="button"
              aria-pressed={range === r.value}
              onClick={() => {
                setRange(r.value);
              }}
              className={cn(
                'rounded-md px-2.5 py-1 text-xs font-medium',
                range === r.value ? 'bg-zinc-800 text-zinc-100' : 'text-zinc-400 hover:text-zinc-100',
              )}
            >
              {r.label}
            </button>
          ))}
        </div>
      }
    >
      <div className="grid gap-6 lg:grid-cols-3">
        <Card title="Earned" className="lg:col-span-2">
          <p className="text-4xl font-semibold tracking-tight text-zinc-50">{data ? formatUsd(data.totalUsd) : '…'}</p>
          {data ? <p className="mt-1 text-xs text-zinc-500">Since {formatDate(data.from)}</p> : null}
          <div className="mt-6">{data ? <DailyBars points={toBars(data.days, data.from, new Date())} /> : null}</div>
        </Card>
        <Card title="By source">
          {data && data.sources.length > 0 ? (
            <ul>
              {data.sources.map((s) => (
                <SourceRow key={`${s.chainId}|${s.type}`} source={s} />
              ))}
            </ul>
          ) : (
            <p className="text-sm text-zinc-500">{data ? 'No rewards in this period.' : 'Loading…'}</p>
          )}
        </Card>
      </div>
      {positions.data && positions.data.positions.length > 0 ? (
        <section className="mt-6">
          <h2 className="mb-3 text-sm font-medium text-zinc-400">Staking and delegations</h2>
          <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
            {positions.data.positions.map((p) => (
              <PositionCard key={`${p.walletId}|${p.chainId}|${p.key}`} position={p} />
            ))}
          </div>
        </section>
      ) : null}
    </Page>
  );
}

/** Rewards of all wallets, or of the one picked in the header switcher (`?wallet=<id>`). */
export default function EarnPage(): JSX.Element {
  return (
    <Suspense fallback={<p className="text-sm text-zinc-500">Loading…</p>}>
      <Earn />
    </Suspense>
  );
}
