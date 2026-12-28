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
import { Alert, Card, Page, ShowMore } from '@/components/ui.tsx';
import { AIRDROPS_HREF, POST_KIND_LABELS, reviewHref, STATUS_LABELS } from '@/lib/airdrops.ts';
import { api } from '@/lib/api.ts';
import { formatDate } from '@/lib/format.ts';
import { errorMessage } from '@/lib/passkeys.ts';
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
      <Link href={reviewHref(group.id)} className="flex items-start justify-between gap-3 py-3">
        <span className="min-w-0">
          <span className="flex flex-wrap items-center gap-2">
            <span className="truncate font-medium text-zinc-100">{group.projectName ?? group.name}</span>
            {group.status ? <span className="text-xs text-zinc-400">{STATUS_LABELS[group.status]}</span> : null}
          </span>
          {group.summary ? <span className="mt-1 block text-xs text-zinc-400">{group.summary}</span> : null}
        </span>
        <span className="shrink-0 text-right text-xs text-zinc-500">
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
  return <p className="text-sm text-zinc-400">{parts.join(' · ')}.</p>;
}

interface ListProps {
  readonly title: string;
  readonly description: string;
  readonly candidates: readonly AirdropCandidateSummary[];
  readonly now: Date;
  readonly showState?: boolean;
  readonly onChanged: () => Promise<void>;
  /** Shown when there are none; the list is left out without it. */
  readonly empty?: string;
}

function CandidateList({ title, description, candidates, now, showState, onChanged, empty }: ListProps) {
  if (candidates.length === 0 && empty === undefined) return null;
  return (
    <Card title={`${title} (${String(candidates.length)})`} description={description}>
      {candidates.length === 0 ? (
        <p className="text-sm text-zinc-500">{empty}</p>
      ) : (
        <ul className="divide-y divide-zinc-800 text-sm">
          {candidates.map((candidate) => (
            <CandidateRow
              key={candidate.id}
              candidate={candidate}
              now={now}
              showState={showState ?? false}
              onChanged={onChanged}
            />
          ))}
        </ul>
      )}
    </Card>
  );
}

/** The candidates out of the way: quiet for a while, ignored, or already a card. Folded. */
function Rest({ candidates, now, onChanged }: Omit<ListProps, 'title' | 'description' | 'empty'>): JSX.Element | null {
  const [open, setOpen] = useState(false);
  if (candidates.length === 0) return null;
  return (
    <div>
      <ShowMore
        hidden={candidates.length}
        open={open}
        what="quiet, ignored or done"
        onToggle={() => {
          setOpen((was) => !was);
        }}
      />
      {open ? (
        <CandidateList
          title="Quiet, ignored or done"
          description={`New ones the channel has not named for ${String(RECENT_DAYS)} days, the ignored ones and those with a card.`}
          candidates={candidates}
          now={now}
          showState
          onChanged={onChanged}
        />
      ) : null}
    </div>
  );
}

function Radar(): JSX.Element {
  const updates = useApiData(api.airdropProposals, cacheKey('airdrop-proposals'));
  const radar = useApiData(api.airdropCandidates, cacheKey('airdrop-candidates'));
  const [now] = useState(() => new Date());
  const error = updates.error ?? radar.error;
  if (error !== undefined) return <Alert tone="error">{errorMessage(error)}</Alert>;
  if (!updates.data || !radar.data) return <p className="text-sm text-zinc-500">Loading…</p>;
  const sections = radarSections(radar.data.candidates, now);
  const reload = async (): Promise<void> => {
    await Promise.all([updates.reload(), radar.reload()]);
  };
  return (
    <Page
      title="Radar"
      description="Projects the channel names as opportunities, without a card yet. Mark the ones worth a card to analyze: we research them and write the card together."
      actions={
        <Link href={AIRDROPS_HREF} className="text-sm text-zinc-400 hover:text-zinc-200">
          Back to airdrops
        </Link>
      }
    >
      <Backlog data={updates.data} />
      {updates.data.groups.length > 0 ? (
        <Card title="News for the cards" description="Posts about cards we already have: review them and add them.">
          <ul className="divide-y divide-zinc-800 text-sm">
            {updates.data.groups.map((group) => (
              <UpdateRow key={group.id} group={group} />
            ))}
          </ul>
        </Card>
      ) : null}
      <CandidateList
        title="To analyze"
        description="The next cards to write."
        candidates={sections.analyze}
        now={now}
        onChanged={reload}
      />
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
      <AddFromText onSaved={reload} />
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
