'use client';

import type {
  AirdropCandidateSummary,
  AirdropProposalGroupSummary,
  AirdropProposalsResponse,
} from '@defigents/api-contract';
import Link from 'next/link';
import { useState, type JSX } from 'react';
import { AddFromText } from '@/components/airdrops/add-from-text.tsx';
import { CandidateRow } from '@/components/airdrops/candidate-row.tsx';
import { CuratorOnly } from '@/components/airdrops/curator-only.tsx';
import { RefreshError } from '@/components/refresh-error.tsx';
import { InfoButton } from '@/components/sheet.tsx';
import { Columns, Empty, Fold, Folds, Page, Section } from '@/components/ui.tsx';
import { AIRDROPS_HREF, POST_KIND_LABELS, reviewHref, STATUS_LABELS } from '@/lib/airdrops.ts';
import { api } from '@/lib/api.ts';
import { formatDate } from '@/lib/format.ts';
import { radarSections, RECENT_DAYS } from '@/lib/radar.ts';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';

/** The dates a group spans: one day, or the first and the last. */
function spanOf(group: AirdropProposalGroupSummary): string {
  const first = formatDate(group.firstPostedAt);
  const last = formatDate(group.lastPostedAt);
  return first === last ? last : `${first} – ${last}`;
}

/** How many posts a group gathers, or what its only post is. */
function postsOf(group: AirdropProposalGroupSummary): string {
  if (group.posts > 1) return `${String(group.posts)} posts`;
  return group.kind ? POST_KIND_LABELS[group.kind] : '';
}

/** News about a card, to review and add to it. */
function UpdateRow({ group }: Readonly<{ group: AirdropProposalGroupSummary }>): JSX.Element {
  return (
    <li>
      <Link
        href={reviewHref(group.id)}
        className="flex flex-col gap-x-4 gap-y-1 py-3 hover:opacity-80 sm:flex-row sm:justify-between"
      >
        <span className="min-w-0">
          <span className="flex flex-wrap items-center gap-2">
            <span className="truncate font-medium text-ink">{group.projectName ?? group.name}</span>
            {group.status ? <span className="text-xs text-sub">{STATUS_LABELS[group.status]}</span> : null}
          </span>
          {group.summary ? <span className="mt-1 block text-xs text-sub">{group.summary}</span> : null}
        </span>
        <span className="flex shrink-0 gap-3 text-xs text-mute sm:block sm:text-right">
          <span className="block">{spanOf(group)}</span>
          <span className="block">
            {postsOf(group)}
            {group.pasted ? ' · pasted' : ''}
          </span>
        </span>
      </Link>
    </li>
  );
}

/** What the model has yet to read, and what it could not. */
function Backlog({ data }: Readonly<{ data: AirdropProposalsResponse }>): JSX.Element | null {
  const parts = [
    data.pendingPosts > 0 ? `${String(data.pendingPosts)} posts waiting to be read` : '',
    data.failedPosts > 0 ? `${String(data.failedPosts)} the model could not read` : '',
  ].filter((part) => part !== '');
  if (parts.length === 0) return null;
  return <p className="text-sm text-sub">{parts.join(' · ')}.</p>;
}

interface ListProps {
  readonly title: string;
  readonly description?: string;
  readonly candidates: readonly AirdropCandidateSummary[];
  readonly now: Date;
  readonly onChanged: () => Promise<void>;
  /** Shown when there are none; the list is left out without it. */
  readonly empty?: string;
}

function CandidateList({ title, description, candidates, now, onChanged, empty }: ListProps) {
  if (candidates.length === 0 && empty === undefined) return null;
  return (
    <Section title={title} count={candidates.length} hint={description}>
      {candidates.length === 0 ? (
        <Empty>{empty}</Empty>
      ) : (
        <ul className="divide-y divide-line text-sm">
          {candidates.map((candidate) => (
            <CandidateRow key={candidate.id} candidate={candidate} now={now} onChanged={onChanged} />
          ))}
        </ul>
      )}
    </Section>
  );
}

/** The candidates out of the way: quiet for a while, ignored, or already a card. Folded. */
function Rest({ candidates, now, onChanged }: Pick<ListProps, 'candidates' | 'now' | 'onChanged'>): JSX.Element | null {
  if (candidates.length === 0) return null;
  return (
    <Folds>
      <Fold
        bare
        title="Quiet, ignored or done"
        count={candidates.length}
        hint={`New ones the channel has not named for ${String(RECENT_DAYS)} days, the ignored ones and those with a card.`}
      >
        <ul className="divide-y divide-line text-sm">
          {candidates.map((candidate) => (
            <CandidateRow key={candidate.id} candidate={candidate} now={now} showState onChanged={onChanged} />
          ))}
        </ul>
      </Fold>
    </Folds>
  );
}

function Radar(): JSX.Element {
  const updates = useApiData(api.airdropProposals, cacheKey('airdrop-proposals'));
  const radar = useApiData(api.airdropCandidates, cacheKey('airdrop-candidates'));
  const [now] = useState(() => new Date());
  if (!updates.data || !radar.data) {
    const failed = updates.error !== undefined || radar.error !== undefined;
    return failed ? <RefreshError requests={[updates, radar]} /> : <p className="text-sm text-mute">Loading…</p>;
  }
  const sections = radarSections(radar.data.candidates, now);
  const reload = async (): Promise<void> => {
    await Promise.all([updates.reload(), radar.reload()]);
  };
  return (
    <Page
      width="full"
      back={{ href: AIRDROPS_HREF, label: 'Airdrops' }}
      title="Radar"
      info={
        <InfoButton title="Radar">
          <p>Projects the channel names as opportunities, without a card yet.</p>
          <p>Mark the ones worth a card to analyze: we research them and write the card together.</p>
        </InfoButton>
      }
    >
      <RefreshError requests={[updates, radar]} />
      <Backlog data={updates.data} />
      <Columns side={<AddFromText onSaved={reload} />}>
        {updates.data.groups.length > 0 ? (
          <Section
            title="News for the cards"
            count={updates.data.groups.length}
            hint="Posts about cards we already have: review them and add them."
          >
            <ul className="divide-y divide-line text-sm">
              {updates.data.groups.map((group) => (
                <UpdateRow key={group.id} group={group} />
              ))}
            </ul>
          </Section>
        ) : null}
        <CandidateList title="To analyze" candidates={sections.analyze} now={now} onChanged={reload} />
        <CandidateList
          title="New"
          description={`Named in the last ${String(RECENT_DAYS)} days, those the channel just found first. Old ones are mostly farmed out.`}
          candidates={sections.fresh}
          now={now}
          onChanged={reload}
          empty="Nothing new."
        />
        <CandidateList
          title="Watching"
          description="Not now, maybe later: those with posts since first."
          candidates={sections.watch}
          now={now}
          onChanged={reload}
        />
        <Rest candidates={sections.rest} now={now} onChanged={reload} />
      </Columns>
    </Page>
  );
}

/** The curator's radar (Fase 2 A8c, ADR 0038): news for the cards, and the candidates for new ones. */
export default function AirdropRadarPage(): JSX.Element {
  return (
    <CuratorOnly>
      <Radar />
    </CuratorOnly>
  );
}
