'use client';

import type { EarnMechanism, EarnResponse, HistoryRange, PositionsResponse } from '@defigents/api-contract';
import { Suspense, useCallback, useState, type JSX } from 'react';
import { DailyBars, toBars } from '@/components/daily-bars.tsx';
import { MechanismPanel } from '@/components/earn/earn-parts.tsx';
import { Alert, Card, cn, Page } from '@/components/ui.tsx';
import { api } from '@/lib/api.ts';
import { MECHANISM_TABS } from '@/lib/earn-view.ts';
import { formatDate, formatPercent, formatUsd } from '@/lib/format.ts';
import { errorMessage } from '@/lib/passkeys.ts';
import { useSession } from '@/lib/session.tsx';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';
import { useSelectedWallet } from '@/lib/wallet-scope.ts';

const RANGES: { value: HistoryRange; label: string }[] = [
  { value: '7d', label: '7D' },
  { value: '30d', label: '30D' },
  { value: '90d', label: '90D' },
  { value: '1y', label: '1Y' },
  { value: 'all', label: 'All' },
];

type Tab = 'overview' | EarnMechanism;

const TABS: readonly { value: Tab; label: string }[] = [
  { value: 'overview', label: 'Overview' },
  ...MECHANISM_TABS.map((t) => ({ value: t.mechanism, label: t.label })),
];

function Toggle<T extends string>({
  label,
  options,
  value,
  onChange,
  className,
}: Readonly<{
  label: string;
  options: readonly { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
  className?: string;
}>): JSX.Element {
  return (
    <div role="group" aria-label={label} className={cn('flex gap-1 rounded-lg bg-zinc-950/60 p-1', className)}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          aria-pressed={value === o.value}
          onClick={() => {
            onChange(o.value);
          }}
          className={cn(
            'shrink-0 rounded-md px-2.5 py-1 text-xs font-medium whitespace-nowrap',
            value === o.value ? 'bg-zinc-800 text-zinc-100' : 'text-zinc-400 hover:text-zinc-100',
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** What is at work in Earn now, and the yearly return it makes. */
function AtWork({ summary }: Readonly<{ summary: PositionsResponse['summary'] | undefined }>): JSX.Element {
  return (
    <Card title="In Earn now">
      <p className="text-3xl font-semibold tracking-tight text-zinc-50 tabular-nums">
        {summary ? formatUsd(summary.valueUsd) : '…'}
      </p>
      {summary?.apy ? (
        <p className="mt-2 text-sm text-zinc-300">
          <span className="font-medium text-emerald-300">{formatPercent(summary.apy)} APR</span> on average, delegation
          rewards included
          {Number(summary.ratedUsd) < Number(summary.valueUsd)
            ? ` (on the ${formatUsd(summary.ratedUsd)} with a known rate)`
            : ''}
        </p>
      ) : (
        <p className="mt-2 text-sm text-zinc-500">{summary ? 'No known rate yet.' : ''}</p>
      )}
    </Card>
  );
}

/** Total and daily bars of the period, and what each mechanism brought in (a click opens its tab). */
function Overview({
  data,
  summary,
  onOpen,
}: Readonly<{
  data: EarnResponse | undefined;
  summary: PositionsResponse['summary'] | undefined;
  onOpen: (tab: Tab) => void;
}>) {
  return (
    <div className="grid gap-6 lg:grid-cols-3">
      <div className="lg:col-span-3">
        <AtWork summary={summary} />
      </div>
      <Card title="Earned" className="lg:col-span-2">
        <p className="text-4xl font-semibold tracking-tight text-zinc-50">{data ? formatUsd(data.totalUsd) : '…'}</p>
        {data ? <p className="mt-1 text-xs text-zinc-500">Since {formatDate(data.from)}</p> : null}
        <div className="mt-6">{data ? <DailyBars points={toBars(data.days, data.from, new Date())} /> : null}</div>
      </Card>
      <Card title="By mechanism">
        <ul className="text-sm">
          {MECHANISM_TABS.map((t) => {
            const value = data?.byMechanism.find((m) => m.mechanism === t.mechanism)?.valueUsd;
            return (
              <li key={t.mechanism} className="border-t border-zinc-800 first:border-t-0">
                <button
                  type="button"
                  onClick={() => {
                    onOpen(t.mechanism);
                  }}
                  className="flex w-full items-center justify-between gap-4 py-3 text-left hover:text-zinc-100"
                >
                  <span className="text-zinc-300">{t.label}</span>
                  <span className="tabular-nums text-zinc-100">{value === undefined ? '…' : formatUsd(value)}</span>
                </button>
              </li>
            );
          })}
        </ul>
      </Card>
    </div>
  );
}

function Earn(): JSX.Element {
  const { tenant } = useSession();
  const walletId = useSelectedWallet();
  const [range, setRange] = useState<HistoryRange>('30d');
  const [tab, setTab] = useState<Tab>('overview');
  const load = useCallback(
    () => (tenant ? api.earn(tenant.id, { walletId, range }) : Promise.resolve(undefined)),
    [tenant, walletId, range],
  );
  const earn = useApiData(load, cacheKey('earn', tenant?.id, walletId, range));
  const loadPositions = useCallback(
    () => (tenant ? api.positions(tenant.id, { walletId }) : Promise.resolve(undefined)),
    [tenant, walletId],
  );
  const positions = useApiData(loadPositions, cacheKey('positions', tenant?.id, walletId));
  const failure = earn.error ?? positions.error;
  if (failure !== undefined) return <Alert tone="error">{errorMessage(failure)}</Alert>;
  const panel = MECHANISM_TABS.find((t) => t.mechanism === tab);
  return (
    <Page
      title="Earn"
      width="wide"
      description="What your wallets earn, by how they earn it. Income is valued at the price of the day it came in."
      actions={<Toggle label="Period" options={RANGES} value={range} onChange={setRange} />}
    >
      <Toggle
        label="Section"
        options={TABS}
        value={tab}
        onChange={setTab}
        className="mb-6 w-fit max-w-full overflow-x-auto"
      />
      {panel ? (
        <MechanismPanel
          key={panel.mechanism}
          mechanism={panel.mechanism}
          blurb={panel.blurb}
          sources={earn.data?.sources ?? []}
          positions={positions.data?.positions ?? []}
        />
      ) : (
        <Overview data={earn.data} summary={positions.data?.summary} onOpen={setTab} />
      )}
    </Page>
  );
}

/** Income of all wallets, or of the one picked in the header switcher (`?wallet=<id>`). */
export default function EarnPage(): JSX.Element {
  return (
    <Suspense fallback={<p className="text-sm text-zinc-500">Loading…</p>}>
      <Earn />
    </Suspense>
  );
}
