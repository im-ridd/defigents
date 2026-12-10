'use client';

import type { AirdropStatus, AirdropSummary } from '@defigents/api-contract';
import Link from 'next/link';
import { useCallback, useState, type JSX } from 'react';
import { AirdropTile, type TileActions } from '@/components/airdrops/airdrop-tile.tsx';
import { AlertsCard, RewardsCard } from '@/components/airdrops/alerts.tsx';
import { Alert, Page, SectionTitle, ShowMore } from '@/components/ui.tsx';
import { sectionsOf, STATUS_LABELS } from '@/lib/airdrops.ts';
import { api } from '@/lib/api.ts';
import { errorMessage } from '@/lib/passkeys.ts';
import { waitingCount } from '@/lib/radar.ts';
import { useSession } from '@/lib/session.tsx';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';

const STATUS_HINTS: Readonly<Record<AirdropStatus, string>> = {
  claim: 'The tokens can be claimed now: worth it only if you used the project before.',
  snapshot: 'A snapshot is announced: the last chance to count.',
  farming: 'Still time to farm.',
  ended: 'Over.',
};

/** Ended or skipped cards shown before "Show more". */
const PAST_SHOWN = 3;

function Tiles({
  projects,
  now,
  actions,
}: Readonly<{ projects: readonly AirdropSummary[]; now: Date; actions?: TileActions | undefined }>): JSX.Element {
  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {projects.map((p) => (
        <AirdropTile key={p.id} project={p} now={now} actions={actions} />
      ))}
    </div>
  );
}

/** What the section does and does not do, in a few lines (A7). */
function HowItWorks(): JSX.Element {
  return (
    <details className="rounded-2xl border border-zinc-800 bg-zinc-900/60 px-4 py-3 text-sm text-zinc-300">
      <summary className="cursor-pointer font-medium text-zinc-100">How this section works</summary>
      <ul className="mt-3 list-disc space-y-1.5 pl-5">
        <li>
          A card is a project where there is something to do: farm points or claim tokens. We pick it from a curated
          channel, research it and write the card ourselves, with our take and its risks; news about it goes in its
          timeline. Where we have a referral, the card&apos;s join button uses it and says so.
        </li>
        <li>
          Track a card to note your tasks day by day and your points (from the list too), your wallets and the accounts
          the project gave you, and what you spent, also for airdrops farmed off chain. Where the project allows it, the
          app reads by itself your activity on its contracts or trading venue, and it warns you about claims, snapshots
          and deadlines.
        </li>
        <li>
          It cannot know whether you are eligible nor how much you will get: projects do not publish that in advance. It
          never claims for you: claims are signed with your own wallet on the project&apos;s site.
        </li>
      </ul>
    </details>
  );
}

function Mine({
  projects,
  now,
  actions,
}: Readonly<{ projects: readonly AirdropSummary[]; now: Date; actions: TileActions | undefined }>): JSX.Element {
  return (
    <section>
      <SectionTitle title="My airdrops" count={projects.length} hint="The cards you track." />
      {projects.length === 0 ? (
        <p className="text-sm text-zinc-500">Nothing tracked yet: open an opportunity below and track it.</p>
      ) : (
        <Tiles projects={projects} now={now} actions={actions} />
      )}
    </section>
  );
}

function Opportunities({
  groups,
  now,
}: Readonly<{ groups: readonly [AirdropStatus, AirdropSummary[]][]; now: Date }>): JSX.Element {
  return (
    <section className="space-y-6">
      <SectionTitle title="Opportunities" hint="Picked from the channel, not tracked yet." />
      {groups.length === 0 ? <p className="text-sm text-zinc-500">No new opportunity right now.</p> : null}
      {groups.map(([status, list]) => (
        <div key={status}>
          <h3 className="mb-1 text-sm font-semibold text-zinc-200">
            {STATUS_LABELS[status]} <span className="font-normal text-zinc-500">· {list.length}</span>
          </h3>
          <p className="mb-3 text-xs text-zinc-500">{STATUS_HINTS[status]}</p>
          <Tiles projects={list} now={now} />
        </div>
      ))}
    </section>
  );
}

function Past({ projects, now }: Readonly<{ projects: readonly AirdropSummary[]; now: Date }>): JSX.Element | null {
  const [open, setOpen] = useState(false);
  if (projects.length === 0) return null;
  return (
    <section>
      <SectionTitle title="Ended or skipped" count={projects.length} hint="Kept for the record." />
      <Tiles projects={open ? projects : projects.slice(0, PAST_SHOWN)} now={now} />
      <ShowMore
        hidden={projects.length - PAST_SHOWN}
        open={open}
        onToggle={() => {
          setOpen(!open);
        }}
      />
    </section>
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

/** The curator's way to the radar, with how much waits there: news for the cards, new candidates. */
function RadarLink(): JSX.Element {
  const updates = useApiData(api.airdropProposals, cacheKey('airdrop-proposals'));
  const radar = useApiData(api.airdropCandidates, cacheKey('airdrop-candidates'));
  const [now] = useState(() => new Date());
  const waiting = (updates.data?.groups.length ?? 0) + waitingCount(radar.data?.candidates ?? [], now);
  return (
    <Link
      href="/airdrops/radar"
      className="inline-flex items-center gap-2 rounded-lg bg-zinc-800 px-4 py-2 text-sm font-medium text-zinc-100 hover:bg-zinc-700"
    >
      Radar
      {waiting > 0 ? (
        <span className="rounded-full bg-emerald-500 px-1.5 text-xs font-semibold text-zinc-950">{waiting}</span>
      ) : null}
    </Link>
  );
}

/**
 * Airdrops (Fase 2, ADR 0037; sections since A7): what the workspace farms, the opportunities picked
 * from a curated channel and the same for every workspace, and the past ones.
 */
export default function AirdropsPage(): JSX.Element {
  const { me, tenant } = useSession();
  const load = useCallback(() => (tenant ? api.airdrops(tenant.id) : Promise.resolve(undefined)), [tenant]);
  const { data, error, reload } = useApiData(load, cacheKey('airdrops', tenant?.id));
  const [now] = useState(() => new Date());
  if (error !== undefined) return <Alert tone="error">{errorMessage(error)}</Alert>;
  if (!data) return <p className="text-sm text-zinc-500">Loading…</p>;
  const sections = sectionsOf(data.projects);
  const canEdit = tenant?.role === 'owner' || tenant?.role === 'admin';
  const actions = tenant && canEdit ? { tenantId: tenant.id, onSaved: reload } : undefined;
  return (
    <Page
      width="wide"
      title="Airdrops"
      description="What you farm, and the opportunities picked from a curated channel."
      actions={
        me.operator ? (
          <div className="flex flex-wrap gap-2">
            <RadarLink />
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
      <HowItWorks />
      {tenant ? (
        <MyAlerts tenantId={tenant.id} canDismiss={tenant.role === 'owner' || tenant.role === 'admin'} />
      ) : null}
      <Mine projects={sections.mine} now={now} actions={actions} />
      <Opportunities groups={sections.opportunities} now={now} />
      <Past projects={sections.past} now={now} />
    </Page>
  );
}
