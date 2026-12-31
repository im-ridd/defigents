'use client';

import type { OperatorSystemResponse } from '@defigents/api-contract';
import { useState, type JSX } from 'react';
import { ListTable, ListTableItem, type ColumnTitle } from '@/components/list-table.tsx';
import { RefreshError } from '@/components/refresh-error.tsx';
import { Badge, Empty, Section, ShowMore, Stat } from '@/components/ui.tsx';
import { jobLabel, sortedJobs, sortedProviders, type Job, type Provider } from '@/lib/admin.ts';
import { formatAgo, formatTime } from '@/lib/format.ts';
import type { ApiData } from '@/lib/use-api-data.ts';

/** Of the jobs, those shown before asking for the others. */
const JOBS_SHOWN = 8;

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

const OUTCOME = {
  ok: { label: 'ok', tone: 'good' },
  failed: { label: 'failed', tone: 'bad' },
  none: { label: 'not run yet', tone: 'neutral' },
} as const;

function outcomeOf(ok: boolean | null): (typeof OUTCOME)[keyof typeof OUTCOME] {
  if (ok === null) return OUTCOME.none;
  return ok ? OUTCOME.ok : OUTCOME.failed;
}

const COLUMNS = '@xl:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)_minmax(0,1fr)_8.5rem]';
const HEAD: readonly ColumnTitle[] = [
  { label: 'Job' },
  { label: 'Last run', align: 'left' },
  { label: 'How often', align: 'left' },
  { label: 'Result' },
];

function JobRow({ job }: Readonly<{ job: Job }>): JSX.Element {
  const outcome = outcomeOf(job.lastOk);
  const last = formatAgo(job.lastFinishedAt);
  const result = job.lastResult === null ? '' : ` · result ${String(job.lastResult)}`;
  const took = `took ${duration(job.durationMs)}${result}`;
  const next = job.nextAt ? `next ${formatTime(job.nextAt)}` : '';
  const count = `${String(job.runs)} runs, ${String(job.failures)} failed`;
  return (
    <ListTableItem columns={COLUMNS}>
      <div className="min-w-0">
        <p className="font-medium text-ink">{jobLabel(job.job)}</p>
        <p className="mt-0.5 text-xs text-mute @xl:hidden">
          {[`last ${last}`, took, every(job.everyMs), next].filter((part) => part !== '').join(' · ')}
        </p>
        {job.lastError ? <p className="mt-0.5 text-xs break-words text-loss">{job.lastError}</p> : null}
      </div>
      <div className="hidden @xl:block">
        <p className="text-ink">{last}</p>
        <p className="text-xs text-mute">{took}</p>
      </div>
      <div className="hidden @xl:block">
        <p className="text-ink">{every(job.everyMs)}</p>
        <p className="text-xs text-mute">{next}</p>
      </div>
      <div className="text-right">
        <Badge tone={outcome.tone}>{outcome.label}</Badge>
        <p className="mt-1 text-xs text-mute">{count}</p>
      </div>
    </ListTableItem>
  );
}

function ProviderRow({ provider }: Readonly<{ provider: Provider }>): JSX.Element {
  let tone: 'good' | 'warn' | 'bad' = 'good';
  if (provider.breaker === 'open') tone = 'bad';
  else if (provider.breaker === 'half-open') tone = 'warn';
  return (
    <li className="py-2.5 text-sm">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="font-medium text-ink">{provider.service}</span>
        <Badge tone={tone}>{provider.breaker === 'closed' ? 'working' : 'paused'}</Badge>
        <span className="text-xs text-mute">
          {provider.calls} calls · {provider.failures} failed
          {provider.quota.map((q) => ` · ${String(q.used)}/${String(q.limit)} this ${q.period}`).join('')}
        </span>
      </div>
      {provider.lastFailure ? (
        <p className="mt-0.5 break-words text-xs text-mute">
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
    <div className="mb-6 grid grid-cols-2 gap-x-6 gap-y-5 sm:grid-cols-4">
      <Stat
        compact
        label="Worker"
        value={data.worker ? 'running' : 'not reporting'}
        hint={
          data.worker
            ? `since ${formatAgo(data.worker.startedAt)} · ${short(data.worker.version)}`
            : 'No report in 5 min'
        }
      />
      <Stat compact label="API" value={short(data.api.version)} hint="Version deployed" />
      <Stat compact label="Failing jobs" value={String(failing)} hint={failing === 0 ? 'None' : 'Last run failed'} />
      <Stat compact label="Database" value={megabytes(data.database.sizeBytes)} />
    </div>
  );
}

function Providers({ providers }: Readonly<{ providers: readonly Provider[] }>): JSX.Element {
  if (providers.length === 0) return <Empty>No report from the worker.</Empty>;
  const { used, idle } = sortedProviders(providers);
  return (
    <>
      <ul className="divide-y divide-line">
        {used.map((p) => (
          <ProviderRow key={p.service} provider={p} />
        ))}
      </ul>
      {idle.length > 0 ? (
        <p className="mt-2 text-xs text-mute">Not called yet: {idle.map((p) => p.service).join(', ')}.</p>
      ) : null}
    </>
  );
}

type System = Readonly<{ system: ApiData<OperatorSystemResponse> }>;

/** Its place while it loads, or when it could not. */
function Waiting({ system }: System): JSX.Element {
  return system.error === undefined ? <Empty>Loading…</Empty> : <RefreshError requests={[system]} />;
}

/** The background work (ADR 0031, A2 and A3): versions and jobs, the failed ones always shown. */
export function BackgroundJobs({ system }: System): JSX.Element {
  const [open, setOpen] = useState(false);
  const { data } = system;
  const jobs = sortedJobs(data?.jobs ?? []);
  const first = Math.max(JOBS_SHOWN, jobs.filter((j) => j.lastOk === false).length);
  const shown = open ? jobs : jobs.slice(0, first);
  return (
    <Section title="Background work" hint="The last run of each kind of job, and when the recurring ones run again.">
      {data === undefined ? (
        <Waiting system={system} />
      ) : (
        <>
          <RefreshError requests={[system]} className="mb-3" />
          <SystemFigures data={data} />
          <ListTable columns={COLUMNS} head={HEAD}>
            {shown.map((j) => (
              <JobRow key={`${j.queue}|${j.job}`} job={j} />
            ))}
          </ListTable>
          <ShowMore
            hidden={jobs.length - shown.length}
            open={open}
            what="jobs"
            onToggle={() => {
              setOpen(!open);
            }}
          />
        </>
      )}
    </Section>
  );
}

export function Queues({ system }: System): JSX.Element {
  const { data } = system;
  return (
    <Section title="Queues">
      {data === undefined ? <Waiting system={system} /> : null}
      {data?.queues.length === 0 ? <Empty>No queue to read.</Empty> : null}
      <ul className="divide-y divide-line text-sm">
        {(data?.queues ?? []).map((q) => (
          <li key={q.name} className="py-2.5">
            <p className="font-medium text-ink">{q.name}</p>
            <p className="text-xs text-sub">
              {q.waiting} waiting · {q.active} running · {q.delayed} planned · {q.failed} failed
            </p>
          </li>
        ))}
      </ul>
    </Section>
  );
}

export function ExternalServices({ system }: System): JSX.Element {
  return (
    <Section title="External services" hint="Since the worker started: calls, failures and budgets used.">
      {system.data === undefined ? <Waiting system={system} /> : <Providers providers={system.data.providers} />}
    </Section>
  );
}
