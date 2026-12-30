'use client';

import type { AirdropStatus, AirdropSummary } from '@defigents/api-contract';
import Link from 'next/link';
import { useCallback, useState, type JSX } from 'react';
import { ForYou } from '@/components/airdrops/for-you.tsx';
import { MineRows, OtherRows, type ListActions } from '@/components/airdrops/project-rows.tsx';
import { RefreshError } from '@/components/refresh-error.tsx';
import { Columns, Empty, Fold, Folds, Section } from '@/components/ui.tsx';
import { sectionsOf, STATUS_LABELS } from '@/lib/airdrops.ts';
import { api } from '@/lib/api.ts';
import { waitingCount } from '@/lib/radar.ts';
import { useSession } from '@/lib/session.tsx';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';

const STATUS_HINTS: Readonly<Record<AirdropStatus, string>> = {
  claim: 'The tokens can be claimed now: worth it only if you used the project before.',
  snapshot: 'A snapshot is announced: the last chance to count.',
  farming: 'Still time to farm.',
  ended: 'Over.',
};

/** What the section does and does not do, in a few lines (A7). */
function HowItWorks(): JSX.Element {
  return (
    <ul className="max-w-3xl list-disc space-y-1.5 pl-5 text-sm text-sub">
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
  );
}

function Opportunities({
  groups,
  now,
  actions,
}: Readonly<{
  groups: readonly [AirdropStatus, AirdropSummary[]][];
  now: Date;
  actions: ListActions | undefined;
}>): JSX.Element {
  const count = groups.reduce((sum, [, list]) => sum + list.length, 0);
  return (
    <Section title="Opportunities" count={count} hint="Picked from the channel, not tracked yet.">
      {groups.length === 0 ? <Empty>No new opportunity right now.</Empty> : null}
      <div className="space-y-6">
        {groups.map(([status, list]) => (
          <div key={status}>
            <h3 className="mb-2 text-sm font-medium text-ink">
              {STATUS_LABELS[status]} <span className="font-normal text-mute">· {STATUS_HINTS[status]}</span>
            </h3>
            <OtherRows projects={list} now={now} actions={actions} />
          </div>
        ))}
      </div>
    </Section>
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
      className="inline-flex items-center gap-2 rounded-lg bg-strong px-4 py-2 text-sm font-medium text-ink hover:bg-edge"
    >
      Radar
      {waiting > 0 ? (
        <span className="rounded-full bg-accent px-1.5 text-xs font-semibold text-page">{waiting}</span>
      ) : null}
    </Link>
  );
}

/** The curator's own buttons, beside the page's title: the radar and a new card. */
export function CuratorLinks(): JSX.Element {
  return (
    <div className="flex flex-wrap gap-2">
      <RadarLink />
      <Link href="/airdrops/edit" className="rounded-lg bg-ink px-4 py-2 text-sm font-medium text-page hover:bg-white">
        New card
      </Link>
    </div>
  );
}

/**
 * Airdrops (Fase 2, ADR 0037; sections since A7), a tab of Earn: what waits for the user, what the workspace
 * farms, the opportunities picked from a curated channel and the same for every workspace, and the past ones.
 */
export function AirdropsSection(): JSX.Element {
  const { tenant } = useSession();
  const load = useCallback(() => (tenant ? api.airdrops(tenant.id) : Promise.resolve(undefined)), [tenant]);
  const airdrops = useApiData(load, cacheKey('airdrops', tenant?.id));
  const { data, error, reload } = airdrops;
  const [now] = useState(() => new Date());
  if (!data) {
    if (error !== undefined) return <RefreshError requests={[airdrops]} />;
    return <p className="text-sm text-mute">Loading…</p>;
  }
  const { mine, opportunities, past } = sectionsOf(data.projects);
  const canEdit = tenant?.role === 'owner' || tenant?.role === 'admin';
  const actions = tenant && canEdit ? { tenantId: tenant.id, onSaved: reload } : undefined;
  return (
    <div className="space-y-4">
      <RefreshError requests={[airdrops]} />
      <Columns side={null}>
        {tenant ? <ForYou tenantId={tenant.id} projects={mine} now={now} actions={actions} /> : null}
        <Section title="My airdrops" count={mine.length} hint="The cards you track.">
          {mine.length === 0 ? (
            <Empty>Nothing tracked yet: track an opportunity below.</Empty>
          ) : (
            <MineRows projects={mine} now={now} actions={actions} />
          )}
        </Section>
        <Opportunities groups={opportunities} now={now} actions={actions} />
        <Folds>
          {past.length === 0 ? null : (
            <Fold bare title="Ended or skipped" count={past.length} hint="Kept for the record.">
              <OtherRows projects={past} now={now} />
            </Fold>
          )}
          <Fold bare title="How this section works">
            <HowItWorks />
          </Fold>
        </Folds>
      </Columns>
    </div>
  );
}
