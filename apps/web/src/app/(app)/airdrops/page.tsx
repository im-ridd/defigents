'use client';

import type { AirdropStatus, AirdropSummary } from '@defigents/api-contract';
import Link from 'next/link';
import { useCallback, useState, type JSX } from 'react';
import { AirdropTile, projectHref } from '@/components/airdrops/airdrop-tile.tsx';
import { AlertsCard, RewardsCard } from '@/components/airdrops/alerts.tsx';
import { Alert, Card, Page, SectionTitle, ShowMore, Toggle } from '@/components/ui.tsx';
import { formatDeadlineDay, groupByStatus, relativeDay, STATUS_LABELS, upcomingDeadlines } from '@/lib/airdrops.ts';
import { api } from '@/lib/api.ts';
import { errorMessage } from '@/lib/passkeys.ts';
import { usePageState } from '@/lib/preferences.ts';
import { useSession } from '@/lib/session.tsx';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';

type Shown = 'all' | 'tracked';

const SHOWN: readonly { value: Shown; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'tracked', label: 'Tracked' },
];

const STATUS_HINTS: Readonly<Record<AirdropStatus, string>> = {
  claim: 'The tokens can be claimed now.',
  snapshot: 'A snapshot is announced: the last chance to count.',
  farming: 'Still time to farm.',
  ended: 'Over: kept for the record.',
};

/** Ended cards shown before "Show more". */
const ENDED_SHOWN = 3;

function ComingUp({ projects, now }: Readonly<{ projects: readonly AirdropSummary[]; now: Date }>): JSX.Element | null {
  const upcoming = upcomingDeadlines(projects, now);
  if (upcoming.length === 0) return null;
  return (
    <Card title="Coming up" description="Deadlines of the next 30 days.">
      <ul className="divide-y divide-zinc-800 text-sm">
        {upcoming.map(({ project, deadline }) => (
          <li key={project.id}>
            <Link href={projectHref(project.id)} className="flex items-center justify-between gap-3 py-2.5">
              <span className="min-w-0">
                <span className="block truncate font-medium text-zinc-100">{project.name}</span>
                <span className="block truncate text-xs text-zinc-400">{deadline.what}</span>
              </span>
              <span className="shrink-0 text-right text-xs">
                <span className="block text-zinc-200">{relativeDay(deadline.date, now)}</span>
                <span className="block text-zinc-500">{formatDeadlineDay(deadline.date)}</span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </Card>
  );
}

function StatusGroup({
  status,
  projects,
  now,
}: Readonly<{ status: AirdropStatus; projects: readonly AirdropSummary[]; now: Date }>): JSX.Element {
  const [open, setOpen] = useState(false);
  const cut = status === 'ended' && !open ? ENDED_SHOWN : projects.length;
  return (
    <section>
      <SectionTitle title={STATUS_LABELS[status]} count={projects.length} hint={STATUS_HINTS[status]} />
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {projects.slice(0, cut).map((p) => (
          <AirdropTile key={p.id} project={p} now={now} />
        ))}
      </div>
      {status === 'ended' ? (
        <ShowMore
          hidden={projects.length - cut}
          open={open}
          onToggle={() => {
            setOpen(!open);
          }}
        />
      ) : null}
    </section>
  );
}

function Empty({ tracked, curator }: Readonly<{ tracked: boolean; curator: boolean }>): JSX.Element {
  if (tracked) return <p className="text-sm text-zinc-500">Nothing tracked yet: open a card and start tracking it.</p>;
  return (
    <p className="text-sm text-zinc-500">
      {curator ? 'No cards yet: add the first one.' : 'No airdrops yet: the list fills in as projects are picked.'}
    </p>
  );
}

/** The workspace's alerts and the rewards its wallets can claim (A6); nothing while they load. */
function MyAlerts({ tenantId, canDismiss }: Readonly<{ tenantId: string; canDismiss: boolean }>): JSX.Element | null {
  const load = useCallback(() => api.airdropAlerts(tenantId), [tenantId]);
  const { data, reload } = useApiData(load, cacheKey('airdrop-alerts', tenantId));
  if (!data) return null;
  return (
    <>
      <AlertsCard tenantId={tenantId} alerts={data.alerts} canDismiss={canDismiss} onChanged={reload} />
      <RewardsCard data={data} />
    </>
  );
}

/** The curator's way to the inbox, with how many projects have proposals waiting. */
function InboxLink(): JSX.Element {
  const { data } = useApiData(api.airdropProposals, cacheKey('airdrop-proposals'));
  const waiting = data?.groups.length ?? 0;
  return (
    <Link
      href="/airdrops/inbox"
      className="inline-flex items-center gap-2 rounded-lg bg-zinc-800 px-4 py-2 text-sm font-medium text-zinc-100 hover:bg-zinc-700"
    >
      Inbox
      {waiting > 0 ? (
        <span className="rounded-full bg-emerald-500 px-1.5 text-xs font-semibold text-zinc-950">{waiting}</span>
      ) : null}
    </Link>
  );
}

/**
 * Airdrops (Fase 2, ADR 0037): the projects worth farming, picked from a curated channel and the
 * same for every workspace; what this workspace does about each one.
 */
export default function AirdropsPage(): JSX.Element {
  const { me, tenant } = useSession();
  const load = useCallback(() => (tenant ? api.airdrops(tenant.id) : Promise.resolve(undefined)), [tenant]);
  const { data, error } = useApiData(load, cacheKey('airdrops', tenant?.id));
  const [shown, setShown] = usePageState<Shown>('airdrops-shown', 'all');
  const [now] = useState(() => new Date());
  if (error !== undefined) return <Alert tone="error">{errorMessage(error)}</Alert>;
  if (!data) return <p className="text-sm text-zinc-500">Loading…</p>;
  const projects = shown === 'tracked' ? data.projects.filter((p) => p.tracking !== null) : data.projects;
  const groups = groupByStatus(projects);
  return (
    <Page
      width="wide"
      title="Airdrops"
      description="Projects worth farming, picked from a curated channel, and what you do for each one."
      actions={
        me.operator ? (
          <div className="flex flex-wrap gap-2">
            <InboxLink />
            <Link
              href="/airdrops/edit"
              className="rounded-lg bg-emerald-500 px-4 py-2 text-sm font-medium text-zinc-950 hover:bg-emerald-400"
            >
              New card
            </Link>
          </div>
        ) : null
      }
    >
      {tenant ? (
        <MyAlerts tenantId={tenant.id} canDismiss={tenant.role === 'owner' || tenant.role === 'admin'} />
      ) : null}
      <Toggle label="Cards shown" options={SHOWN} value={shown} onChange={setShown} className="w-fit" />
      <ComingUp projects={projects} now={now} />
      {groups.length === 0 ? <Empty tracked={shown === 'tracked'} curator={me.operator} /> : null}
      {groups.map(([status, list]) => (
        <StatusGroup key={status} status={status} projects={list} now={now} />
      ))}
    </Page>
  );
}
