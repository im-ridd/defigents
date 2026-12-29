'use client';

import type { OperatorSystemResponse } from '@defigents/api-contract';
import { useEffect, type JSX } from 'react';
import { Alert, Badge, Card, Stat } from '@/components/ui.tsx';
import { api } from '@/lib/api.ts';
import { formatAgo } from '@/lib/format.ts';
import { errorMessage } from '@/lib/passkeys.ts';
import { useApiData } from '@/lib/use-api-data.ts';

/** The page reads again this often while it is open. */
const POLL_MS = 30_000;

/** What each kind of job does, in words. */
const JOB_LABEL: Readonly<Record<string, string>> = {
  'plan-snapshots': 'Plan the balance readings',
  'snapshot-wallet': 'Balances of a wallet',
  'refresh-prices': 'Prices',
  'refresh-workspace': 'Refresh button',
  'check-exchange': 'Exchange key check',
  'plan-history': 'Plan the history steps',
  'sync-history': 'History step of a wallet',
  'backfill-prices': 'Past prices',
  'refresh-yields': 'Pool yields',
  'refresh-protocols': 'Protocols and hacks',
  'refresh-candles': 'Price candles',
  'refresh-live-candles': 'Live candles',
  'refresh-campaigns': 'Merkl campaigns',
  'refresh-pool-links': 'Pool deposit pages',
  'read-followed-positions': 'Followed traders: positions',
  'read-followed-fills': 'Followed traders: moves',
  'read-followed-curves': 'Followed traders: PnL curves',
  'refresh-trader-candidates': 'Trader leaderboard',
  'analyze-trader-candidates': 'Trader analysis',
  'read-top-positioning': 'Top traders positioning',
  'read-market-fast': 'Market: Hyperliquid',
  'read-market-hourly': 'Market: crowd, sentiment, macro',
  'record-market-signals': 'Market signals',
  'refresh-smart-money-lists': 'Nansen smart money lists',
  'discover-followed-chains': 'Followed wallets: EVM networks',
  'read-followed-evm-moves': 'Followed wallets: EVM moves',
  'read-followed-evm-balances': 'Followed wallets: EVM balances',
  'resolve-name': 'Name lookup',
  'accounts-exist': 'Account lookup',
  'find-trade-ideas': 'Trade ideas',
  'record-swap-quotes': 'Swap price comparison',
  'refresh-swap-coins': 'Swap coins',
};

type Job = OperatorSystemResponse['jobs'][number];
type Provider = OperatorSystemResponse['providers'][number];

function every(ms: number | null): string {
  if (ms === null) return 'on demand';
  const minutes = Math.round(ms / 60_000);
  if (minutes < 60) return `every ${String(minutes)} min`;
  return `every ${String(Math.round(minutes / 60))} h`;
}

function duration(ms: number | null): string {
  if (ms === null) return '—';
  return ms < 1000 ? `${String(ms)} ms` : `${(ms / 1000).toFixed(1)} s`;
}

function megabytes(bytes: number): string {
  return `${new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 }).format(bytes / 1_048_576)} MB`;
}

function JobRow({ job }: Readonly<{ job: Job }>): JSX.Element {
  let tone: 'good' | 'bad' | 'neutral' = 'neutral';
  if (job.lastOk === true) tone = 'good';
  else if (job.lastOk === false) tone = 'bad';
  let outcome = 'not run yet';
  if (job.lastOk === true) outcome = 'ok';
  else if (job.lastOk === false) outcome = 'failed';
  return (
    <li className="py-2.5 text-sm">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="font-medium text-zinc-100">{JOB_LABEL[job.job] ?? job.job}</span>
        <Badge tone={tone}>{outcome}</Badge>
        <span className="text-xs text-zinc-500">{every(job.everyMs)}</span>
      </div>
      <p className="mt-0.5 text-xs text-zinc-500">
        last {formatAgo(job.lastFinishedAt)} · took {duration(job.durationMs)}
        {job.lastResult === null ? '' : ` · result ${String(job.lastResult)}`}
        {job.nextAt ? ` · next ${new Date(job.nextAt).toLocaleTimeString('en-US')}` : ''} · {job.runs} runs,{' '}
        {job.failures} failed
      </p>
      {job.lastError ? <p className="mt-0.5 break-words text-xs text-red-300">{job.lastError}</p> : null}
    </li>
  );
}

function ProviderRow({ provider }: Readonly<{ provider: Provider }>): JSX.Element {
  let tone: 'good' | 'warn' | 'bad' = 'good';
  if (provider.breaker === 'open') tone = 'bad';
  else if (provider.breaker === 'half-open') tone = 'warn';
  return (
    <li className="py-2.5 text-sm">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="font-medium text-zinc-100">{provider.service}</span>
        <Badge tone={tone}>{provider.breaker === 'closed' ? 'working' : 'paused'}</Badge>
        <span className="text-xs text-zinc-500">
          {provider.calls} calls · {provider.failures} failed
          {provider.quota.map((q) => ` · ${String(q.used)}/${String(q.limit)} this ${q.period}`).join('')}
        </span>
      </div>
      {provider.lastFailure ? (
        <p className="mt-0.5 break-words text-xs text-zinc-500">
          last failure {formatAgo(provider.lastFailure.at)}: {provider.lastFailure.kind} ·{' '}
          {provider.lastFailure.message}
        </p>
      ) : null}
    </li>
  );
}

function SystemFigures({ data }: Readonly<{ data: OperatorSystemResponse }>): JSX.Element {
  const failing = data.jobs.filter((j) => j.lastOk === false).length;
  const short = (version: string): string => (version.length > 10 ? version.slice(0, 7) : version);
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 sm:gap-3">
      <Stat
        label="Worker"
        value={data.worker ? 'running' : 'not reporting'}
        hint={
          data.worker
            ? `since ${formatAgo(data.worker.startedAt)} · ${short(data.worker.version)}`
            : 'No report in 5 min'
        }
      />
      <Stat label="API" value={short(data.api.version)} hint="Version deployed" />
      <Stat label="Failing jobs" value={String(failing)} hint={failing === 0 ? 'None' : 'Last run failed'} />
      <Stat label="Database" value={megabytes(data.database.sizeBytes)} />
    </div>
  );
}

/** Services with something to say first (paused, failing, busiest); the ones not called yet apart. */
function sortedProviders(providers: readonly Provider[]): { used: Provider[]; idle: Provider[] } {
  const trouble = (p: Provider): number => (p.breaker === 'closed' ? 0 : 2) + (p.failures > 0 ? 1 : 0);
  const used = providers
    .filter((p) => p.calls > 0 || p.breaker !== 'closed')
    .toSorted((a, b) => trouble(b) - trouble(a) || b.calls - a.calls);
  return { used, idle: providers.filter((p) => !used.includes(p)) };
}

function Providers({ providers }: Readonly<{ providers: readonly Provider[] }>): JSX.Element {
  if (providers.length === 0) return <p className="text-sm text-zinc-500">No report from the worker.</p>;
  const { used, idle } = sortedProviders(providers);
  return (
    <>
      <ul className="divide-y divide-zinc-800">
        {used.map((p) => (
          <ProviderRow key={p.service} provider={p} />
        ))}
      </ul>
      {idle.length > 0 ? (
        <p className="mt-2 text-xs text-zinc-500">Not called yet: {idle.map((p) => p.service).join(', ')}.</p>
      ) : null}
    </>
  );
}

/** The background work (ADR 0031, A2 and A3): jobs, queues, external services, versions. */
export function SystemStatus(): JSX.Element {
  const { data, error, reload } = useApiData(api.operatorSystem);
  useEffect(() => {
    const timer = setInterval(() => {
      reload().catch(() => undefined);
    }, POLL_MS);
    return () => {
      clearInterval(timer);
    };
  }, [reload]);
  if (error !== undefined) return <Alert tone="error">{errorMessage(error)}</Alert>;
  if (!data) return <p className="text-sm text-zinc-500">Loading…</p>;
  return (
    <>
      <SystemFigures data={data} />
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Card
          title="Background jobs"
          description="The last run of each kind of job, and when the recurring ones run again."
        >
          <ul className="divide-y divide-zinc-800">
            {data.jobs.map((j) => (
              <JobRow key={`${j.queue}|${j.job}`} job={j} />
            ))}
          </ul>
        </Card>
        <div className="flex min-w-0 flex-col gap-6">
          <Card title="Queues">
            <ul className="divide-y divide-zinc-800 text-sm">
              {data.queues.length === 0 ? <li className="py-2 text-zinc-500">No queue to read.</li> : null}
              {data.queues.map((q) => (
                <li key={q.name} className="flex flex-wrap justify-between gap-2 py-2">
                  <span className="font-medium text-zinc-100">{q.name}</span>
                  <span className="text-xs text-zinc-400">
                    {q.waiting} waiting · {q.active} running · {q.delayed} planned · {q.failed} failed
                  </span>
                </li>
              ))}
            </ul>
          </Card>
          <Card title="External services" description="Since the worker started: calls, failures and budgets used.">
            <Providers providers={data.providers} />
          </Card>
        </div>
      </div>
    </>
  );
}
